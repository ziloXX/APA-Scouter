import { toId } from "../normalize";
import { dbApi } from "../apiClient";
import { computeDateGaps, type DateRange, type ScoutRefresh } from "../scoutCache";
import { sidesFromRow, teamFromSide } from "../teams";
import type { ScoutRun } from "./run";

interface ScoutCache {
  alts: Array<{ alt_id: string; alt_name: string; source?: string }>;
  coverage: DateRange[];
  scoutReplays: any[];
  refresh?: ScoutRefresh | null;
}

/** Alts asociadas por las reglas viejas (por ganador): se revalidan con pairings. */
const LEGACY_SOURCES = ["scout", "pairing-v1", "pairing-v2"];

/**
 * Fase 0: lo que la base ya sabe de este jugador y tier. Usa la DB como caché
 * incremental: solo se scoutean los rangos de fechas no cubiertos, y una
 * actualización conserva el contexto de los torneos activos.
 */
export async function loadCache(run: ScoutRun): Promise<void> {
  const { params, log, requestedRange } = run;
  log({ text: "Consultando la base de datos…", kind: "phase" });
  try {
    const cache = await dbApi<ScoutCache>("/scout-cache", { smogonId: run.smogonId, format: run.format });

    if (params.fullRescan || cache.alts.some((a) => LEGACY_SOURCES.includes(a.source ?? ""))) {
      const discard = [...LEGACY_SOURCES, ...(params.fullRescan ? ["pairing-v3"] : [])];
      cache.alts = cache.alts.filter((a) => !discard.includes(a.source ?? ""));
      cache.scoutReplays = [];
      cache.coverage = [];
      cache.refresh = null;
      log({ text: "Revalidando alts antiguas mediante pairings y sustituciones", kind: "info" });
    }

    const cachedAltIds = new Set(cache.alts.map((a) => a.alt_id));
    for (const a of cache.alts) {
      run.altIds.add(a.alt_id);
      if (!run.knownNames.has(a.alt_id)) run.knownNames.set(a.alt_id, a.alt_name);
    }
    if (cache.alts.length > 0) log({ text: `${cache.alts.length} alts conocidas de scouts anteriores`, kind: "info" });

    addCachedTeams(run, cache.scoutReplays);

    run.gaps = computeDateGaps(requestedRange, cache.coverage);
    const refresh = (run.refresh = cache.refresh ?? null);
    run.incremental =
      !!refresh &&
      requestedRange.from >= refresh.from &&
      requestedRange.to >= refresh.to &&
      cache.coverage.some((range) => range.from <= requestedRange.from && range.to >= refresh.to) &&
      run.gaps.every((gap) => gap.from >= refresh.to);
    if (run.incremental) run.nextThreads = refresh!.threads.filter((thread) => run.isRecent(thread.lastActivity));
    if (run.cachedTeams.length > 0)
      log({ text: `${run.cachedTeams.length} equipos recuperados del caché`, kind: "info" });

    // Alts nuevas aportadas a mano => la cobertura guardada ya no vale: con ellas
    // la reconstrucción puede encontrar torneos/pairings que antes eran invisibles
    const newManualAlts = params.alts.map(toId).filter((id) => id && !cachedAltIds.has(id));
    if (newManualAlts.length > 0 && cache.coverage.length > 0) {
      rescanWholeRange(run);
      log({ text: "Alts nuevas: re-scouteando todo el período", kind: "info" });
    } else if (cache.coverage.length > 0 && cache.scoutReplays.length === 0) {
      // Cobertura guardada pero sin un solo equipo: el scout que la escribió
      // falló a medias. No confiar en ella (si no, queda en 0 para siempre).
      rescanWholeRange(run);
      log({ text: "Caché vacío pero marcado como completo: re-scouteando", kind: "info" });
    }
  } catch {
    run.dbAvailable = false;
    // No falta nada del resultado (se scoutea todo de cero): no es una advertencia
    log({ text: "Base de datos no disponible: scouting completo sin caché", kind: "info" });
  }

  // "Re-scoutear todo": ignora cobertura y equipos guardados (las alts sembradas
  // se conservan) — para refrescar un scout que se sospecha incompleto
  if (params.fullRescan) {
    rescanWholeRange(run);
    run.cachedTeams = [];
    run.cachedIds.clear();
    log({ text: "Re-scouting completo: ignorando lo guardado", kind: "info" });
  }

  run.threadActivity = new Map(run.nextThreads.map((thread) => [thread.threadId, thread.lastActivity]));
}

/** Equipos ya guardados (join de scout_replays con replays) dentro del rango pedido. */
function addCachedTeams(run: ScoutRun, rows: any[]) {
  for (const row of rows) {
    const sides = sidesFromRow(row);
    if (!sides) continue; // fila corrupta
    const slot = row.p1_name === row.player_name ? "p1" : "p2";
    const team = teamFromSide(sides, slot, run.format, {
      playerName: row.player_name,
      won: row.won === null || row.won === undefined ? undefined : row.won === 1,
      source: row.source,
      tournament: row.tournament ?? undefined,
    });
    if (run.inRange(team.uploadTime)) {
      run.cachedTeams.push(team);
      run.cachedIds.add(team.replayId);
    }
  }
}

function rescanWholeRange(run: ScoutRun) {
  run.incremental = false;
  run.nextThreads = [];
  run.gaps = [run.requestedRange];
}
