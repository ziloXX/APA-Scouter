import { dbApi } from "../apiClient";
import { mapLimit } from "../concurrency";
import { PUBLIC_MAX_PAGES, PUBLIC_PAGE_SIZE, searchPublicReplays, type ReplayJson } from "../showdown";
import { sidesFromRow, teamFromSide } from "../teams";
import type { ScoutRun } from "./run";

/*
 * Fases 4 (API pública de Showdown) y 4.5 (archivo de la base). No dependen de
 * Smogon salvo por las alts que el foro descubra, así que para las alts ya
 * conocidas arrancan junto con el foro. Cada fase se separa en buscar
 * candidatos (en paralelo) e incorporarlos después del foro, con las mismas
 * reglas que si hubieran corrido al final: lo que encontró el foro tiene
 * prioridad sobre lo público, y lo público sobre el archivo.
 */

type PublicCandidates = Array<{ altId: string; replays: ReplayJson[] }>;
type ArchiveCandidates = Array<{ altId: string; row: any }>;

/** Fase 4: replays públicas de cada alt dentro del rango (descargadas). */
export async function findPublicReplays(run: ScoutRun, altIds: string[]): Promise<PublicCandidates> {
  const { log, signal } = run;
  // Antes la API se leía solo hasta 51 replays: los scouts guardados sin esta
  // marca se vuelven a paginar completos una vez. "Conocido" es solo lo guardado
  // por scouts anteriores (que ya paginaron todo), no lo descubierto en este.
  const knownPublic = run.incremental && run.refresh?.publicPaged ? (id: string) => run.cachedIds.has(id) : undefined;
  const out: PublicCandidates = [];
  await mapLimit(altIds, 3, async (altId) => {
    if (signal.cancelled) return;
    try {
      const { items, complete } = await searchPublicReplays(altId, run.format, run.fromTs, signal, knownPublic);
      if (!complete) {
        run.publicPaged = false;
        // Llegar al tope no invalida el scout: solo quedan afuera sus replays públicas más viejas
        if (!signal.cancelled) {
          log({
            text: `${run.nameOf(altId)}: más de ${PUBLIC_PAGE_SIZE * PUBLIC_MAX_PAGES} replays públicas, se revisaron las más recientes`,
            kind: "info",
          });
        }
      }
      const wanted = items.filter(
        (item) =>
          !run.found.has(item.id) &&
          !run.cachedIds.has(item.id) &&
          item.uploadtime >= run.fromTs &&
          item.uploadtime <= run.toTs,
      );
      await run.replays.prefetch(wanted.map((item) => item.id));
      const replays: ReplayJson[] = [];
      for (const item of wanted) {
        const replay = await run.replays.get(item.id);
        if (replay?.log) replays.push(replay);
      }
      out.push({ altId, replays });
    } catch (error) {
      run.incomplete = true; // API pública caída: seguimos con lo que hay
      log({
        text: `No se pudieron buscar replays públicas de ${run.nameOf(altId)}: ${error instanceof Error ? error.message : String(error)}`,
        kind: "warn",
      });
    }
  });
  return out;
}

/** Suma las replays públicas que el foro no encontró antes. */
export function addPublicReplays(run: ScoutRun, candidates: PublicCandidates) {
  for (const { altId, replays } of candidates) {
    let added = 0;
    for (const replay of replays) {
      if (run.found.has(replay.id)) continue;
      run.found.set(replay.id, { replay, source: "publica", tournament: "Públicas" });
      added++;
    }
    if (added > 0) run.log({ text: `${run.nameOf(altId)}: ${added} replays públicas`, kind: "info" });
  }
}

/** Fase 4.5: replays guardadas por otros scouts (ej. Live Tours de esta tier) donde juegue una alt. */
export async function findArchivedReplays(run: ScoutRun, altIds: string[]): Promise<ArchiveCandidates> {
  if (!run.dbAvailable) return [];
  const knownIds = [...new Set([...run.found.keys(), ...run.cachedIds])];
  const out: ArchiveCandidates = [];
  await mapLimit(altIds, 4, async (altId) => {
    if (run.signal.cancelled) return;
    try {
      const { replays } = await dbApi<{ replays: any[] }>("/replays-by-player", {
        format: run.format,
        playerId: altId,
        // Pasado el límite de la API queda la deduplicación local como respaldo
        excludeIds: knownIds.length <= 10000 ? knownIds : undefined,
        from: run.fromTs,
        to: run.toTs,
      });
      for (const row of replays) out.push({ altId, row });
    } catch {
      // DB caída a mitad de camino: el archivo es un extra
    }
  });
  return out;
}

/** Suma las partidas del archivo que no aparecieron por el foro ni por la API pública. */
export function addArchivedReplays(run: ScoutRun, candidates: ArchiveCandidates) {
  for (const { altId, row } of candidates) {
    if (run.found.has(row.id) || run.cachedIds.has(row.id) || !run.inRange(row.uploadtime ?? undefined)) continue;
    const sides = sidesFromRow(row);
    if (!sides) continue; // fila corrupta
    const slot = row.p1_id === altId ? "p1" : "p2";
    run.archiveTeams.push(teamFromSide(sides, slot, run.format, { source: "publica", tournament: "Archivo APA" }));
    run.cachedIds.add(row.id);
  }
  if (run.archiveTeams.length > 0)
    run.log({ text: `${run.archiveTeams.length} replays recuperadas del archivo`, kind: "info" });
}
