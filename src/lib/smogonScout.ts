import type { ScoutedTeam, SmogonScoutParams } from "../types";
import { loadCache } from "./smogon/cache";
import { scanForum } from "./smogon/forum";
import { addArchivedReplays, addPublicReplays, findArchivedReplays, findPublicReplays } from "./smogon/publicSweep";
import { buildResults, saveScout } from "./smogon/results";
import { createScoutRun, type Log } from "./smogon/run";

export { seriesOf } from "./smogon/format";
export type { SmogonLogEntry } from "./smogon/run";

/**
 * Smogon Scouter: obtiene replays (incluso privadas) desde los posts del usuario en
 * el foro, reconstruye torneos para encontrar sus derrotas, junta sus alts y
 * termina barriendo la API pública de Showdown y el archivo de la base de datos.
 *
 * Fases: 0 caché de la base · 1 posts propios · 3 sus torneos · 3.5 torneos donde
 * solo perdió · 4 API pública · 4.5 archivo · guardado. Ver src/lib/smogon/.
 */
export async function scoutSmogon(
  params: SmogonScoutParams,
  log: Log,
  signal: { cancelled: boolean },
  /** Si hay equipos en caché, se entregan al instante por acá mientras el resto sigue en segundo plano */
  onPartial?: (teams: ScoutedTeam[]) => void,
): Promise<ScoutedTeam[]> {
  const run = createScoutRun(params, log, signal);

  await loadCache(run);
  if (run.cachedTeams.length > 0 && onPartial && !signal.cancelled) {
    onPartial([...run.cachedTeams].sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0)));
  }

  // La API pública y el archivo no dependen de Smogon: para las alts ya conocidas
  // corren mientras el foro espera el anti-flood de sus búsquedas
  const knownAlts = [...run.altIds];
  log({ text: "Barriendo la API pública de Showdown con sus alts…", kind: "phase" });
  if (run.dbAvailable) log({ text: "Buscando en el archivo de la base de datos…", kind: "phase" });
  const early = Promise.all([findPublicReplays(run, knownAlts), findArchivedReplays(run, knownAlts)]);

  if (run.gaps.length > 0) {
    await scanForum(run);
  } else {
    log({ text: "Todo el período pedido ya estaba scouteado: usando el caché", kind: "phase" });
  }
  const [publicReplays, archived] = await early;
  if (signal.cancelled) return [];

  // Lo que encontró el foro tiene prioridad; después lo público y al final el archivo
  addPublicReplays(run, publicReplays);
  const newAlts = [...run.altIds].filter((id) => !knownAlts.includes(id));
  if (newAlts.length > 0) addPublicReplays(run, await findPublicReplays(run, newAlts));
  addArchivedReplays(run, [...archived, ...(newAlts.length > 0 ? await findArchivedReplays(run, newAlts) : [])]);

  const results = buildResults(run);
  await saveScout(run, results);

  if (run.replays.failures > 0) {
    log({ text: `${run.replays.failures} replays no respondieron en Showdown`, kind: "warn" });
  }
  log({
    text: `${run.incomplete ? "Scout incompleto: reintentá para recuperar lo que faltó" : "Listo"}: ${results.teams.length} equipos, ${run.altIds.size} alts identificadas`,
    kind: run.incomplete ? "warn" : "phase",
  });
  return results.teams;
}
