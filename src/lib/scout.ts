import { parseReplayLog } from "./parser";
import { toId } from "./normalize";
import { dbApi } from "./apiClient";
import { mapLimit } from "./concurrency";
import { fetchReplay, SHOWDOWN_CONCURRENCY } from "./showdown";
import { toStoredReplay, type StoredReplayWire } from "./scoutCache";
import { sidesFromRow, SLOTS, teamFromSide, type ReplaySides } from "./teams";
import type { ScoutedTeam, ScoutParams, ScoutProgress } from "../types";

/** No marcar cobertura si hay replays muy recientes: pueden faltar otras aún subiéndose */
const FRESH_WINDOW_S = 48 * 3600;
/** IDs por consulta a la base */
const DB_BATCH = 200;

interface NumberRange {
  start: number;
  end: number;
}

/**
 * Recorre todos los números entre start y end reconstruyendo los links de smogtours
 * y devuelve los equipos usados por cualquiera de los usernames buscados.
 * Los rangos ya scouteados por cualquier usuario salen de la base de datos sin
 * tocar Showdown; el resto se descarga y queda guardado para el futuro.
 * (La búsqueda por usuario de Showdown no sirve acá: omite las replays unlisted.)
 */
export async function scoutLiveTour(
  params: ScoutParams,
  onProgress: (p: ScoutProgress) => void,
  signal?: { cancelled: boolean },
): Promise<ScoutedTeam[]> {
  const { format, start, end } = params;
  const targetIds = new Set(params.usernames.map(toId).filter(Boolean));
  const replayId = (n: number) => `smogtours-${format}-${n}`;

  const numbers: number[] = [];
  for (let n = Math.min(start, end); n <= Math.max(start, end); n++) numbers.push(n);

  const results: ScoutedTeam[] = [];
  let checked = 0;
  const report = () => onProgress({ checked, total: numbers.length, found: results.length });
  const addTeams = (sides: ReplaySides) => {
    for (const slot of SLOTS) {
      const name = sides.players[slot];
      if (name && targetIds.has(toId(name))) results.push(teamFromSide(sides, slot, format));
    }
  };

  // ---------- Cobertura previa: qué números ya están en la base ----------
  let coverage: NumberRange[] = [];
  let dbAvailable = true;
  try {
    coverage = (await dbApi<{ coverage: NumberRange[] }>("/livetour-coverage", { format })).coverage;
  } catch {
    dbAvailable = false;
  }
  const isCovered = (n: number) => coverage.some((r) => n >= r.start && n <= r.end);
  const cachedNums = numbers.filter(isCovered);
  const toFetch = numbers.filter((n) => !isCovered(n));

  // ---------- Números cubiertos: se resuelven desde la DB, sin tocar Showdown ----------
  if (cachedNums.length > 0) {
    try {
      const rows: any[] = [];
      for (let i = 0; i < cachedNums.length; i += DB_BATCH) {
        if (signal?.cancelled) return [];
        const ids = cachedNums.slice(i, i + DB_BATCH).map(replayId);
        rows.push(...(await dbApi<{ replays: any[] }>("/replays-by-ids", { ids, playerIds: [...targetIds] })).replays);
      }
      // Se publica solo cuando todos los lotes respondieron: un reintento no duplica equipos
      for (const row of rows) {
        const sides = sidesFromRow(row);
        if (sides) addTeams(sides); // fila corrupta: se ignora
      }
      checked += cachedNums.length;
    } catch {
      // Si la base no responde, el rango cubierto se pide a Showdown
      toFetch.push(...cachedNums);
    }
    report();
  }

  // ---------- Números nuevos: fetch a Showdown + guardado ----------
  const storedNew: StoredReplayWire[] = [];
  let maxUploadtime = 0;
  let failed = 0;
  await mapLimit(toFetch, SHOWDOWN_CONCURRENCY, async (n) => {
    if (signal?.cancelled) return;
    try {
      const replay = await fetchReplay(replayId(n));
      if (replay?.log) {
        const parsed = parseReplayLog(replay.log);
        storedNew.push(
          toStoredReplay(replay.id, format, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, {
            leads: parsed.leads,
          }),
        );
        maxUploadtime = Math.max(maxUploadtime, replay.uploadtime ?? 0);
        addTeams({ replayId: replay.id, uploadTime: replay.uploadtime, ...parsed });
      }
    } catch {
      failed++;
    }
    checked++;
    report();
  });

  // ---------- Guardar replays nuevas + cobertura ----------
  if (dbAvailable && !signal?.cancelled && toFetch.length > 0) {
    // Si el rango tiene replays de las últimas 48h puede haber otras aún subiéndose:
    // se guardan las replays pero el rango NO queda marcado como cubierto.
    const isFresh = storedNew.length === 0 || maxUploadtime > Date.now() / 1000 - FRESH_WINDOW_S;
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
    throw new Error(
      `No se pudieron consultar ${failed} replays. Reintentá el scout; el rango no quedó marcado como completo.`,
    );
  }

  // Orden cronológico (por número de replay)
  results.sort((a, b) => a.replayId.localeCompare(b.replayId, undefined, { numeric: true }));
  return results;
}
