import { parseReplayLog } from "./parser";
import { toId } from "./normalize";
import { dbApi, toStoredReplay, type StoredReplayWire } from "./scoutCache";
import type { PokemonSet, ScoutedTeam, ScoutParams, ScoutProgress } from "../types";

const CONCURRENCY = 15;
/** No marcar cobertura si hay replays muy recientes: pueden faltar otras aún subiéndose */
const FRESH_WINDOW_S = 48 * 3600;

interface ReplayJson {
  id: string;
  format: string;
  players?: string[];
  log: string;
  uploadtime?: number;
}

interface NumberRange {
  start: number;
  end: number;
}

async function fetchReplay(replayId: string): Promise<ReplayJson | null> {
  const res = await fetch(`/showdown-replays/${replayId}.json`);
  if (!res.ok) throw new Error("No se pudo consultar Showdown. Reintentá el scout.");
  return (await res.json()) as ReplayJson | null;
}

/**
 * Recorre todos los números entre start y end reconstruyendo los links de smogtours
 * y devuelve los equipos usados por cualquiera de los usernames buscados.
 * Los rangos ya scouteados por cualquier usuario salen de la base de datos sin
 * tocar Showdown; el resto se descarga y queda guardado para el futuro.
 */
export async function scoutLiveTour(
  params: ScoutParams,
  onProgress: (p: ScoutProgress) => void,
  signal?: { cancelled: boolean }
): Promise<ScoutedTeam[]> {
  const { format, start, end } = params;
  const targetIds = new Set(params.usernames.map(toId).filter(Boolean));

  const numbers: number[] = [];
  for (let n = Math.min(start, end); n <= Math.max(start, end); n++) numbers.push(n);

  const results: ScoutedTeam[] = [];
  let checked = 0;

  const addResultFromParsed = (
    replayId: string,
    uploadtime: number | undefined,
    players: Record<string, string>,
    teams: Record<string, PokemonSet[]>,
    winner: string | undefined,
    leads?: Record<string, string[]>,
    replayUrl?: string
  ) => {
    for (const slot of ["p1", "p2"] as const) {
      const name = players[slot];
      if (name && targetIds.has(toId(name))) {
        const oppSlot = slot === "p1" ? "p2" : "p1";
        results.push({
          replayId,
          replayUrl: replayUrl ?? `https://replay.pokemonshowdown.com/${replayId}`,
          format,
          playerName: name,
          opponentName: players[oppSlot] ?? "?",
          uploadTime: uploadtime,
          won: winner === undefined ? undefined : toId(winner) === toId(name),
          team: teams[slot] ?? [],
          leads: leads?.[slot],
        });
      }
    }
  };

  // ---------- Cobertura previa: qué números ya están en la base ----------
  let coverage: NumberRange[] = [];
  let dbAvailable = true;
  try {
    coverage = (await dbApi<{ coverage: NumberRange[] }>("/livetour-coverage", { format }))
      .coverage;
  } catch {
    dbAvailable = false;
  }
  const isCovered = (n: number) => coverage.some((r) => n >= r.start && n <= r.end);
  const cachedNums = numbers.filter(isCovered);
  const toFetch = numbers.filter((n) => !isCovered(n));
  let cachedReadSucceeded = false;

  // ---------- Números cubiertos: se resuelven desde la DB, sin tocar Showdown ----------
  if (cachedNums.length > 0) {
    try {
      const replays: any[] = [];
      for (let i = 0; i < cachedNums.length; i += 200) {
        if (signal?.cancelled) return [];
        const ids = cachedNums.slice(i, i + 200).map((n) => `smogtours-${format}-${n}`);
        const batch = await dbApi<{ replays: any[] }>("/replays-by-ids", { ids, playerIds: [...targetIds] });
        replays.push(...batch.replays);
      }
      // Publish only after every batch succeeds, so fallback cannot duplicate teams.
      for (const row of replays) {
        try {
          const data = JSON.parse(row.data) as { teams: Record<string, PokemonSet[]>; leads?: Record<string, string[]>; replayUrl?: string };
          addResultFromParsed(
            row.id,
            row.uploadtime ?? undefined,
            { p1: row.p1_name, p2: row.p2_name },
            data.teams,
            row.winner_id ?? undefined,
            data.leads,
            data.replayUrl
          );
        } catch {
          // fila corrupta: la ignoramos
        }
      }
      cachedReadSucceeded = true;
    } catch {
      // Retry the covered range at Showdown if the database cannot be read.
      toFetch.push(...cachedNums);
    }
    if (cachedReadSucceeded) checked += cachedNums.length;
    onProgress({ checked, total: numbers.length, found: results.length });
  }

  // ---------- Números nuevos: fetch a Showdown + guardado ----------
  const storedNew: StoredReplayWire[] = [];
  let maxUploadtime = 0;
  let index = 0;
  let failed = 0;

  const worker = async () => {
    while (index < toFetch.length) {
      if (signal?.cancelled) return;
      const n = toFetch[index++];
      const replayId = `smogtours-${format}-${n}`;
      let replay: ReplayJson | null;
      try { replay = await fetchReplay(replayId); }
      catch {
        failed++;
        checked++;
        onProgress({ checked, total: numbers.length, found: results.length });
        continue;
      }
      checked++;

      if (replay?.log) {
        const parsed = parseReplayLog(replay.log);
        storedNew.push(
          toStoredReplay(replay.id, format, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, toId, { leads: parsed.leads })
        );
        if (replay.uploadtime && replay.uploadtime > maxUploadtime) {
          maxUploadtime = replay.uploadtime;
        }
        addResultFromParsed(replay.id, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, parsed.leads);
      }
      onProgress({ checked, total: numbers.length, found: results.length });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, toFetch.length) }, () => worker())
  );

  // ---------- Guardar replays nuevas + cobertura ----------
  if (dbAvailable && !signal?.cancelled && toFetch.length > 0) {
    // Si el rango tiene replays de las últimas 48h puede haber otras aún subiéndose:
    // guardamos las replays pero NO marcamos el rango como cubierto.
    const isFresh =
      storedNew.length === 0 || maxUploadtime > Date.now() / 1000 - FRESH_WINDOW_S;
    try {
      await dbApi("/livetour-save", {
        format,
        replays: storedNew,
        coverage: isFresh || failed > 0 ? null : { start: Math.min(...toFetch), end: Math.max(...toFetch) },
      });
    } catch {
      // sin DB no hay caché, pero el scout sigue siendo válido
    }
  }

  if (failed > 0 && !signal?.cancelled) {
    throw new Error(`No se pudieron consultar ${failed} replays. Reintentá el scout; el rango no quedó marcado como completo.`);
  }

  // Orden cronológico (por número de replay)
  results.sort((a, b) => a.replayId.localeCompare(b.replayId, undefined, { numeric: true }));
  return results;
}
