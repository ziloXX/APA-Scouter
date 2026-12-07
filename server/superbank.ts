import type { ScouterDb } from "./db";
import type { PokemonSet } from "../src/types";
import { toId } from "../src/lib/normalize";
import { defaultReplayUrl } from "../src/lib/teams";
import {
  indexBankEntries,
  matchTeamAgainstBank,
  parseApaBankRows,
  parseReplayBankRows,
  parseSampleTeams,
  upgradeReplayBankItems,
  type ApaReplayLike,
  type BankTeamEntry,
  type CompleteTeamQuery,
  type CompleteTeamsResponse,
  type TeamBankMatch,
} from "../src/lib/superbankMatch";

const RB_URL = (format: string) => `https://sanos-gaming.github.io/Replay-Bank/format-data/${format}/data.json`;
const SAMPLE_URL = (format: string) => `https://data.pkmn.cc/teams/${format}.json`;

const MAX_EXTERNAL = 6;
const MAX_APA = 12;
const EXTERNAL_TTL_MS = 6 * 3600 * 1000;
const RETRY_TTL_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 12_000;

interface ExternalCacheEntry {
  ts: number;
  ttl: number;
  etag?: string;
  rbEntries: BankTeamEntry[];
  sampleEntries: BankTeamEntry[];
  knownItems: Map<string, string>;
}

interface ApaCacheEntry {
  entries: BankTeamEntry[];
  knownItems: Map<string, string>;
}

function setLru<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value!);
}

function parseSets(value: unknown): PokemonSet[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((mon) => mon && typeof mon.species === "string" && mon.species)
    .map((mon) => ({
      species: mon.species,
      ...(typeof mon.item === "string" ? { item: mon.item } : {}),
      ...(typeof mon.ability === "string" ? { ability: mon.ability } : {}),
      ...(typeof mon.teraType === "string" ? { teraType: mon.teraType } : {}),
      moves: Array.isArray(mon.moves) ? mon.moves.filter((m: unknown) => typeof m === "string") : [],
    }));
}

async function fetchJsonSafe(
  url: string,
  etag?: string,
): Promise<{ status: "ok"; data: unknown; etag?: string } | { status: "not_modified" } | { status: "missing" } | { status: "error" }> {
  try {
    const headers: Record<string, string> = {};
    if (etag) headers["if-none-match"] = etag;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status === 304) return { status: "not_modified" };
    if (res.status === 404 || res.status === 410) return { status: "missing" };
    if (!res.ok) return { status: "error" };
    return { status: "ok", data: await res.json(), etag: res.headers.get("etag") ?? undefined };
  } catch {
    return { status: "error" };
  }
}

/**
 * Servicio del Superbanco en el servidor: combina las replays de APA Scouter (DB local/Turso)
 * con las fuentes externas usadas por APACalc (Sanos Replay Bank y Smogon Sample Teams).
 */
export function createSuperbank(getDb: () => Promise<ScouterDb>) {
  const extCache = new Map<string, ExternalCacheEntry>();
  const pendingExt = new Map<string, Promise<ExternalCacheEntry>>();
  const apaCache = new Map<string, Promise<ApaCacheEntry>>();

  async function loadExternal(format: string): Promise<ExternalCacheEntry> {
    const prev = extCache.get(format);
    if (prev && Date.now() - prev.ts < prev.ttl) {
      setLru(extCache, format, prev, MAX_EXTERNAL);
      return prev;
    }
    const existing = pendingExt.get(format);
    if (existing) return existing;

    const pending = (async (): Promise<ExternalCacheEntry> => {
      const [rbRes, sampleRes] = await Promise.all([
        fetchJsonSafe(RB_URL(format), prev?.etag),
        fetchJsonSafe(SAMPLE_URL(format)),
      ]);

      const knownItems = new Map<string, string>();
      let sampleEntries: BankTeamEntry[];
      if (sampleRes.status === "ok") {
        sampleEntries = parseSampleTeams(sampleRes.data, knownItems);
      } else if (sampleRes.status === "missing") {
        sampleEntries = [];
      } else {
        sampleEntries = prev?.sampleEntries ?? [];
        if (prev) for (const [k, v] of prev.knownItems) knownItems.set(k, v);
      }

      let rbEntries: BankTeamEntry[];
      let etag = prev?.etag;
      if (rbRes.status === "ok") {
        rbEntries = parseReplayBankRows(rbRes.data, knownItems);
        etag = rbRes.etag;
      } else if (rbRes.status === "not_modified" && prev) {
        rbEntries = prev.rbEntries;
      } else if (rbRes.status === "missing") {
        rbEntries = [];
        etag = undefined;
      } else {
        rbEntries = prev?.rbEntries ?? [];
      }

      const bothErrored = rbRes.status === "error" && sampleRes.status === "error";
      const entry: ExternalCacheEntry = {
        ts: Date.now(),
        ttl: bothErrored ? RETRY_TTL_MS : EXTERNAL_TTL_MS,
        etag,
        rbEntries,
        sampleEntries,
        knownItems,
      };
      setLru(extCache, format, entry, MAX_EXTERNAL);
      return entry;
    })().finally(() => {
      if (pendingExt.get(format) === pending) pendingExt.delete(format);
    });

    pendingExt.set(format, pending);
    return pending;
  }

  function loadApa(format: string): Promise<ApaCacheEntry> {
    const cached = apaCache.get(format);
    if (cached) {
      setLru(apaCache, format, cached, MAX_APA);
      return cached;
    }
    const pending = (async (): Promise<ApaCacheEntry> => {
      const { replays, tournaments } = await (await getDb()).getBankRows(format);
      const tourMap = new Map<string, string>();
      for (const row of tournaments) {
        const id = String(row.replay_id);
        if (!tourMap.has(id)) tourMap.set(id, String(row.tournament));
      }
      const list: ApaReplayLike[] = [];
      for (const row of replays) {
        let data: any;
        try {
          data = JSON.parse(String(row.data));
        } catch {
          continue;
        }
        const teams: [PokemonSet[], PokemonSet[]] = [parseSets(data?.teams?.p1), parseSets(data?.teams?.p2)];
        if (teams[0].length !== 6 && teams[1].length !== 6) continue;
        const id = String(row.id);
        list.push({
          id,
          url: typeof data.replayUrl === "string" ? data.replayUrl : defaultReplayUrl(id),
          uploadtime: row.uploadtime == null ? null : Number(row.uploadtime),
          tournament: tourMap.get(id) ?? null,
          players: [String(row.p1_name), String(row.p2_name)],
          teams,
        });
      }
      const knownItems = new Map<string, string>();
      const entries = parseApaBankRows(list, knownItems);
      return { entries, knownItems };
    })();

    setLru(apaCache, format, pending, MAX_APA);
    pending.catch(() => {
      if (apaCache.get(format) === pending) apaCache.delete(format);
    });
    return pending;
  }

  function invalidate(format?: string) {
    if (format === undefined) apaCache.clear();
    else apaCache.delete(toId(format));
  }

  async function completeTeams(format: string, queries: CompleteTeamQuery[]): Promise<CompleteTeamsResponse> {
    const formatId = toId(format);
    if (!formatId || queries.length === 0) {
      return { matches: {}, stats: { apa: 0, rb: 0, sample: 0 } };
    }

    const [apa, ext] = await Promise.all([loadApa(formatId), loadExternal(formatId)]);
    const rbEntries = upgradeReplayBankItems(ext.rbEntries, apa.knownItems);

    const allEntries = [...apa.entries, ...ext.sampleEntries, ...rbEntries];
    const index = indexBankEntries(allEntries);
    const matches: Record<string, TeamBankMatch> = {};
    for (const query of queries) {
      const match = matchTeamAgainstBank(query, index, allEntries);
      if (match) matches[query.key] = match;
    }

    return {
      matches,
      stats: {
        apa: apa.entries.length,
        rb: ext.rbEntries.length,
        sample: ext.sampleEntries.length,
      },
    };
  }

  return { completeTeams, invalidate };
}

export type Superbank = ReturnType<typeof createSuperbank>;
