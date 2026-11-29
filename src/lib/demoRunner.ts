import { mapLimit } from "./concurrency";
import {
  BKC_FALLBACK,
  DEMO_SCENARIOS,
  FINCHINATOR_2025_CACHE,
  SOULWIND_FALLBACK,
  matchDemoLiveTour,
  matchDemoSmogon,
  type DemoScenarioId,
} from "./demoData";
import { toId } from "./normalize";
import { parseReplayLog } from "./parser";
import { fetchReplay, searchPublicReplays, SHOWDOWN_CONCURRENCY } from "./showdown";
import type { SmogonLogEntry } from "./smogonScout";
import { SLOTS, teamFromSide } from "./teams";
import type { ScoutedTeam, ScoutParams, ScoutProgress, SmogonScoutParams } from "../types";

export const DEMO_RESTRICTION_MSG =
  "En la demo pública solo están habilitados los 3 casos sugeridos (BKC, SoulWind y Finchinator). La búsqueda libre es exclusiva de la instancia con acceso de la comunidad APA.";

function parseDateFloor(ymd: string): number {
  return ymd ? Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 1000) : 0;
}

function parseDateCeil(ymd: string): number {
  return ymd ? Math.floor(Date.parse(`${ymd}T23:59:59Z`) / 1000) : Number.POSITIVE_INFINITY;
}

function filterAndSort(teams: ScoutedTeam[], from: string, to: string): ScoutedTeam[] {
  const fromTs = parseDateFloor(from);
  const toTs = parseDateCeil(to);
  const seen = new Map<string, ScoutedTeam>();
  for (const team of teams) {
    if (team.uploadTime && (team.uploadTime < fromTs || team.uploadTime > toTs)) continue;
    if (!seen.has(team.replayId)) seen.set(team.replayId, team);
  }
  return [...seen.values()].sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0));
}

async function fetchAndParseReplay(
  replayId: string,
  targetId: string,
  format: string,
  annotateTournament: boolean,
): Promise<ScoutedTeam | null> {
  const replay = await fetchReplay(replayId);
  if (!replay?.log) return null;
  const parsed = parseReplayLog(replay.log);
  for (const slot of SLOTS) {
    const name = parsed.players[slot];
    if (name && toId(name) === targetId) {
      const isTour = replay.id.startsWith("smogtours-");
      return teamFromSide(
        { replayId: replay.id, uploadTime: replay.uploadtime, ...parsed },
        slot,
        format,
        annotateTournament
          ? { source: isTour ? "post" : "publica", tournament: isTour ? "Smogon Tours" : "Públicas" }
          : undefined,
      );
    }
  }
  return null;
}

export async function runDemoLiveTourScout(
  params: ScoutParams,
  onProgress: (p: ScoutProgress) => void,
  signal: { cancelled: boolean },
): Promise<ScoutedTeam[]> {
  if (!matchDemoLiveTour(params)) throw new Error(DEMO_RESTRICTION_MSG);

  const lo = Math.min(params.start, params.end);
  const hi = Math.max(params.start, params.end);
  const numbers = Array.from({ length: hi - lo + 1 }, (_, idx) => lo + idx);
  const results: ScoutedTeam[] = [];
  let checked = 0;
  let failed = 0;
  const report = () => onProgress({ checked, total: numbers.length, found: results.length });

  await mapLimit(numbers, SHOWDOWN_CONCURRENCY, async (num) => {
    if (signal.cancelled) return;
    try {
      const team = await fetchAndParseReplay(`smogtours-${params.format}-${num}`, "bkc", params.format, false);
      if (team) results.push(team);
    } catch {
      failed++;
    }
    checked++;
    if (!signal.cancelled) report();
  });

  if (signal.cancelled) return [];
  if (results.length === 0 && failed > 0) return BKC_FALLBACK;
  results.sort((a, b) => a.replayId.localeCompare(b.replayId, undefined, { numeric: true }));
  return results;
}

async function fetchMissingReplays(
  userId: string,
  format: string,
  fromTs: number,
  toTs: number,
  knownIds: Set<string>,
  limit: number,
  signal: { cancelled: boolean },
  onFound?: (count: number) => void,
): Promise<{ fetched: ScoutedTeam[]; failed: boolean }> {
  try {
    const sweep = await searchPublicReplays(userId, format, fromTs, signal, (id) => knownIds.has(id));
    if (signal.cancelled) return { fetched: [], failed: false };
    const candidates = sweep.items
      .filter((item) => item.uploadtime >= fromTs && item.uploadtime <= toTs && !knownIds.has(item.id))
      .slice(0, limit);
    if (candidates.length === 0) return { fetched: [], failed: false };
    onFound?.(candidates.length);

    const fetched: ScoutedTeam[] = [];
    await mapLimit(candidates, SHOWDOWN_CONCURRENCY, async (item) => {
      if (signal.cancelled) return;
      try {
        const team = await fetchAndParseReplay(item.id, userId, format, true);
        if (team) fetched.push(team);
      } catch {
        // Ignorar replay caída individualmente en demo
      }
    });
    return { fetched, failed: false };
  } catch {
    return { fetched: [], failed: true };
  }
}

export async function runDemoSmogonScout(
  params: SmogonScoutParams,
  onLog: (entry: SmogonLogEntry) => void,
  signal: { cancelled: boolean },
  onCached?: (teams: ScoutedTeam[]) => void,
): Promise<{ scenarioId: DemoScenarioId; teams: ScoutedTeam[] }> {
  const scenario = matchDemoSmogon(params);
  if (!scenario) throw new Error(DEMO_RESTRICTION_MSG);

  const userId = toId(params.smogonUser);
  const fromStr = params.from || scenario.smogonParams?.from || "2026-06-01";
  const fromTs = parseDateFloor(fromStr);
  const toTs = parseDateCeil(params.to);

  const baseCache = scenario.id === "smogon-finchinator" && !params.fullRescan ? FINCHINATOR_2025_CACHE : null;

  if (baseCache) {
    const visibleCache = filterAndSort(baseCache, fromStr, params.to);
    onCached?.(visibleCache);
    onLog({ text: `Historial previo cargado (${visibleCache.length} partidas). Buscando novedades…`, kind: "info" });
  } else {
    onLog({ text: `Buscando partidas recientes de ${params.smogonUser} en ${params.format}…`, kind: "info" });
  }

  const knownIds = new Set((baseCache ?? []).map((t) => t.replayId));
  const limit = scenario.id === "smogon-soulwind" ? 12 : 14;
  const { fetched, failed } = await fetchMissingReplays(
    userId,
    params.format,
    fromTs,
    toTs,
    knownIds,
    limit,
    signal,
    (count) => onLog({ text: `Descargando ${count} replay(s) real(es) desde Pokémon Showdown…`, kind: "info" }),
  );
  if (signal.cancelled) return { scenarioId: scenario.id, teams: [] };

  let combined = [...fetched, ...(baseCache ?? [])];
  if (combined.length === 0 && failed) {
    combined = scenario.id === "smogon-finchinator" ? FINCHINATOR_2025_CACHE : SOULWIND_FALLBACK;
  }
  const finalTeams = filterAndSort(combined, fromStr, params.to);
  return { scenarioId: scenario.id, teams: finalTeams };
}

export function scenarioExists(id?: string | null): id is DemoScenarioId {
  return DEMO_SCENARIOS.some((s) => s.id === id);
}
