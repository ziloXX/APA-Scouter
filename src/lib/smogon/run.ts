import { toId } from "../normalize";
import { addDays, today, type DateRange, type ScoutRefresh } from "../scoutCache";
import type { ReplayJson } from "../showdown";
import type { SearchHit } from "../smogonTypes";
import type { ScoutedTeam, SmogonScoutParams } from "../../types";
import { DEFAULT_FROM, tierAliases } from "./format";
import { createReplayStore } from "./replays";

export interface SmogonLogEntry {
  text: string;
  /** warn = falló algo y el scout puede estar incompleto; notice = aviso para el usuario que no es una falla */
  kind: "phase" | "info" | "warn" | "notice";
}

export type Log = (entry: SmogonLogEntry) => void;

export interface FoundReplay {
  replay: ReplayJson;
  source: ScoutedTeam["source"];
  /** Serie/torneo del que salió ("Públicas" para la API de Showdown) */
  tournament: string;
}

const DAY_MS = 86400000;

/** Estado de un scout de Smogon que comparten todas sus fases. */
export function createScoutRun(params: SmogonScoutParams, log: Log, signal: { cancelled: boolean }) {
  const smogonId = toId(params.smogonUser);
  const requestedRange: DateRange = { from: params.from || DEFAULT_FROM, to: params.to || today() };
  const fromTs = Date.parse(requestedRange.from) / 1000;
  const toTs = Date.parse(requestedRange.to) / 1000 + 86400;

  // Su nombre de Smogon suele ser también su main de Showdown
  const altIds = new Set<string>([...params.alts.map(toId).filter(Boolean), smogonId]);
  const knownNames = new Map<string, string>(); // id -> nombre visible
  for (const name of [params.smogonUser, ...params.alts]) knownNames.set(toId(name), name);

  const run = {
    params,
    log,
    signal,
    smogonId,
    format: params.format,
    tierIds: tierAliases(params.format),
    startedAt: Date.now(),
    requestedRange,
    fromTs,
    toTs,
    altIds,
    knownNames,
    /** Alguna búsqueda/lectura falló: el scout quedó incompleto y NO debe marcar cobertura */
    incomplete: false,
    replays: createReplayStore(signal, () => {
      run.incomplete = true;
    }),
    /** Replays nuevas encontradas en este scout, por id */
    found: new Map<string, FoundReplay>(),

    // ---- Caché de la base (fase 0) ----
    dbAvailable: true,
    cachedTeams: [] as ScoutedTeam[],
    /** Replays que ya están en el resultado (caché y archivo): no se vuelven a procesar */
    cachedIds: new Set<string>(),
    /** Rangos de fechas sin scoutear */
    gaps: [requestedRange] as DateRange[],
    refresh: null as ScoutRefresh | null,
    /** Actualización de un scout previo: solo posts nuevos y torneos activos */
    incremental: false,
    /** Torneos activos a revisar en la próxima actualización */
    nextThreads: [] as ScoutRefresh["threads"],
    /** Threads activos que no cambiaron desde la última vez */
    skippedThreads: new Set<number>(),
    /** Última actividad vista por thread (fecha de su post más nuevo en las búsquedas) */
    threadActivity: new Map<number, number>(),

    // ---- Barrido público y archivo (fases 4 y 4.5) ----
    archiveTeams: [] as ScoutedTeam[],
    /** La API pública se recorrió entera para todas las alts */
    publicPaged: true,

    inRange: (uploadTime: number | undefined) =>
      uploadTime === undefined || (uploadTime >= fromTs && uploadTime <= toTs),

    addAlt(name: string) {
      const id = toId(name);
      if (id && !altIds.has(id)) {
        altIds.add(id);
        log({ text: `Alt detectada: ${name}`, kind: "info" });
      }
      if (id && !knownNames.has(id)) knownNames.set(id, name);
    },

    nameOf: (id: string) => knownNames.get(id) ?? id,

    rememberHits(hits: SearchHit[]) {
      for (const hit of hits)
        if (hit.threadId) {
          const date = Date.parse(hit.date);
          if (Number.isFinite(date))
            run.threadActivity.set(hit.threadId, Math.max(run.threadActivity.get(hit.threadId) ?? 0, date));
        }
    },

    /** En una actualización solo interesa lo publicado desde la búsqueda anterior. */
    isNewHit: (hit: SearchHit) =>
      !run.incremental ||
      !Number.isFinite(Date.parse(hit.date)) ||
      Date.parse(hit.date) >= run.refresh!.checkedAt - 60000,

    /** Rango de búsqueda en Smogon para un hueco de fechas (los pairings pueden ser previos). */
    searchWindow(gap: DateRange, lookbackDays = 0) {
      const newerThan = run.incremental
        ? gap.from < run.refresh!.to
          ? gap.from
          : run.refresh!.to
        : gap.from !== DEFAULT_FROM
          ? addDays(gap.from, -lookbackDays)
          : undefined;
      return { newerThan, olderThan: gap.to !== today() ? gap.to : undefined };
    },

    isRecent: (time: number) => time >= run.startedAt - 30 * DAY_MS,
  };
  return run;
}

export type ScoutRun = ReturnType<typeof createScoutRun>;
