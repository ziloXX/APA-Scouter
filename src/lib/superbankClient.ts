import { dbApi } from "./apiClient";
import { IS_DEMO_MODE } from "./demoMode";
import { toId } from "./normalize";
import {
  indexBankEntries,
  matchTeamAgainstBank,
  parseApaBankRows,
  parseReplayBankRows,
  parseSampleTeams,
  scoutGameKey,
  upgradeReplayBankItems,
  type ApaReplayLike,
  type BankTeamEntry,
  type CompleteTeamQuery,
  type CompleteTeamsResponse,
  type TeamBankMatch,
} from "./superbankMatch";
import type { ScoutedTeam } from "../types";

const RB_URL = (format: string) => `https://sanos-gaming.github.io/Replay-Bank/format-data/${format}/data.json`;
const SAMPLE_URL = (format: string) => `https://data.pkmn.cc/teams/${format}.json`;
const QUERY_BATCH = 1000;

interface DemoExternalData {
  rbEntries: BankTeamEntry[];
  sampleEntries: BankTeamEntry[];
  knownItems: Map<string, string>;
}

const demoExtCache = new Map<string, Promise<DemoExternalData>>();

async function fetchDemoJson(url: string): Promise<{ ok: boolean; missing?: boolean; data?: unknown }> {
  try {
    const res = await fetch(url);
    if (res.status === 404 || res.status === 410) return { ok: true, missing: true, data: [] };
    if (!res.ok) return { ok: false };
    return { ok: true, data: await res.json() };
  } catch {
    return { ok: false };
  }
}

function loadDemoExternal(format: string): Promise<DemoExternalData> {
  const cached = demoExtCache.get(format);
  if (cached) return cached;
  const pending = (async (): Promise<DemoExternalData> => {
    const [rbRes, sampleRes] = await Promise.all([fetchDemoJson(RB_URL(format)), fetchDemoJson(SAMPLE_URL(format))]);
    if (!rbRes.ok && !sampleRes.ok) {
      throw new Error("No se pudieron descargar las fuentes del superbanco.");
    }
    const knownItems = new Map<string, string>();
    const sampleEntries = sampleRes.ok ? parseSampleTeams(sampleRes.data, knownItems) : [];
    const rbEntries = rbRes.ok ? parseReplayBankRows(rbRes.data, knownItems) : [];
    return { rbEntries, sampleEntries, knownItems };
  })();
  demoExtCache.set(format, pending);
  pending.catch(() => {
    if (demoExtCache.get(format) === pending) demoExtCache.delete(format);
  });
  return pending;
}

async function completeInDemo(
  format: string,
  queries: CompleteTeamQuery[],
  scoutGames: ScoutedTeam[],
): Promise<CompleteTeamsResponse> {
  const ext = await loadDemoExternal(format);
  const localReplays: ApaReplayLike[] = scoutGames.map((g) => ({
    id: g.replayId,
    url: g.replayUrl,
    uploadtime: g.uploadTime ?? null,
    tournament: g.tournament ?? null,
    players: [g.playerName, g.opponentName],
    teams: [g.team, g.opponentTeam ?? []],
  }));
  const apaKnown = new Map<string, string>();
  const apaEntries = parseApaBankRows(localReplays, apaKnown);
  const rbEntries = upgradeReplayBankItems(ext.rbEntries, apaKnown);

  const allEntries = [...apaEntries, ...ext.sampleEntries, ...rbEntries];
  const index = indexBankEntries(allEntries);
  const matches: Record<string, TeamBankMatch> = {};
  for (const query of queries) {
    const match = matchTeamAgainstBank(query, index, allEntries);
    if (match) matches[query.key] = match;
  }

  return {
    matches,
    stats: {
      apa: apaEntries.length,
      rb: ext.rbEntries.length,
      sample: ext.sampleEntries.length,
    },
  };
}

/**
 * Consulta el superbanco (APA Scouter + Replay Bank + Sample Teams) para completar
 * los sets de equipos completos (6/6) en los resultados del scout actual.
 */
export async function completeScoutTeams(
  teams: ScoutedTeam[],
  signal: { cancelled: boolean },
): Promise<CompleteTeamsResponse> {
  const byFormat = new Map<string, { queries: CompleteTeamQuery[]; seenKeys: Set<string>; games: ScoutedTeam[] }>();

  for (const t of teams) {
    const formatId = toId(t.format);
    if (!/^[a-z0-9]{2,64}$/.test(formatId)) continue;
    let bucket = byFormat.get(formatId);
    if (!bucket) {
      bucket = { queries: [], seenKeys: new Set(), games: [] };
      byFormat.set(formatId, bucket);
    }
    bucket.games.push(t);
    if (t.team.length !== 6) continue;
    const key = scoutGameKey(t);
    if (bucket.seenKeys.has(key)) continue;
    bucket.seenKeys.add(key);
    bucket.queries.push({
      key,
      replayId: t.replayId,
      playerName: t.playerName,
      team: t.team,
    });
  }

  const out: CompleteTeamsResponse = { matches: {}, stats: { apa: 0, rb: 0, sample: 0 } };
  if (byFormat.size === 0) return out;

  for (const [format, bucket] of byFormat) {
    if (signal.cancelled || bucket.queries.length === 0) continue;

    if (IS_DEMO_MODE) {
      const res = await completeInDemo(format, bucket.queries, bucket.games);
      if (signal.cancelled) return out;
      Object.assign(out.matches, res.matches);
      out.stats.apa += res.stats.apa;
      out.stats.rb += res.stats.rb;
      out.stats.sample += res.stats.sample;
      continue;
    }

    let formatStatsAdded = false;
    for (let i = 0; i < bucket.queries.length; i += QUERY_BATCH) {
      if (signal.cancelled) return out;
      const chunk = bucket.queries.slice(i, i + QUERY_BATCH);
      const res = await dbApi<CompleteTeamsResponse>("/complete-teams", { format, teams: chunk });
      if (signal.cancelled) return out;
      Object.assign(out.matches, res.matches);
      if (!formatStatsAdded) {
        out.stats.apa += res.stats.apa;
        out.stats.rb += res.stats.rb;
        out.stats.sample += res.stats.sample;
        formatStatsAdded = true;
      }
    }
  }

  return out;
}
