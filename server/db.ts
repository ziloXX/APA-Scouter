import { createClient, type Client, type InArgs } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { toId } from "../src/lib/normalize";
import type { ScoutRefresh } from "../src/lib/scoutCache";

export interface StoredReplay {
  id: string;
  format: string;
  uploadtime: number | null;
  p1Name: string;
  p2Name: string;
  p1Id: string;
  p2Id: string;
  winnerId: string | null;
  /** JSON: { teams: { p1: PokemonSet[], p2: PokemonSet[] } } */
  data: string;
}

export interface StoredAlt {
  smogonId: string;
  altId: string;
  altName: string;
  source: string;
}

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;
}

export interface NumberRange {
  start: number;
  end: number;
}

export interface ScoutReplayRow {
  smogonId: string;
  format: string;
  replayId: string;
  source: string;
  tournament: string | null;
  playerName: string;
  won: number | null; // 1 | 0 | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS replays (
  id TEXT PRIMARY KEY,
  format TEXT NOT NULL,
  uploadtime INTEGER,
  p1_name TEXT NOT NULL,
  p2_name TEXT NOT NULL,
  p1_id TEXT NOT NULL,
  p2_id TEXT NOT NULL,
  winner_id TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS replays_p1 ON replays (p1_id, format);
CREATE INDEX IF NOT EXISTS replays_p2 ON replays (p2_id, format);
CREATE TABLE IF NOT EXISTS alts (
  smogon_id TEXT NOT NULL,
  alt_id TEXT NOT NULL,
  alt_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL,
  PRIMARY KEY (smogon_id, alt_id)
);
CREATE TABLE IF NOT EXISTS smogon_coverage (
  smogon_id TEXT NOT NULL,
  format TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  scouted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS smogon_coverage_key ON smogon_coverage (smogon_id, format);
CREATE TABLE IF NOT EXISTS scout_replays (
  smogon_id TEXT NOT NULL,
  format TEXT NOT NULL,
  replay_id TEXT NOT NULL,
  source TEXT NOT NULL,
  tournament TEXT,
  player_name TEXT NOT NULL,
  won INTEGER,
  PRIMARY KEY (smogon_id, format, replay_id)
);
CREATE TABLE IF NOT EXISTS livetour_coverage (
  format TEXT NOT NULL,
  start_n INTEGER NOT NULL,
  end_n INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS livetour_coverage_key ON livetour_coverage (format);
CREATE TABLE IF NOT EXISTS thread_posts (
  thread_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  page INTEGER NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  links TEXT NOT NULL,
  PRIMARY KEY (thread_id, post_id)
);
CREATE TABLE IF NOT EXISTS shared_scouts (
  token TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  results TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shared_scout_keys (
  scout_key TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS shared_scout_aliases (
  token TEXT PRIMARY KEY,
  scout_key TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS maintenance_migrations (
  name TEXT PRIMARY KEY,
  completed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scout_refresh (
  smogon_id TEXT NOT NULL,
  format TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (smogon_id, format)
);`;

const PURGE_ID = "2026-09-25-quality-reset-and-stable-links";

function scoutKey(smogonId: string, format: string): string | null {
  const user = toId(smogonId);
  const tier = toId(format);
  return user && tier ? `smogon:${user}:${tier}` : null;
}

function legacyScoutKey(summaryJson: string): string | null {
  try {
    const summary = JSON.parse(summaryJson);
    if (!Array.isArray(summary)) return null;
    const user = summary.find((row) => row?.label === "Rival (Smogon)")?.value;
    const tier = summary.find((row) => row?.label === "Tier")?.value;
    return typeof user === "string" && typeof tier === "string" ? scoutKey(user, tier) : null;
  } catch {
    return null;
  }
}

/** One-time reset: retain only manual identities and historic token aliases, never stale scout payloads. */
async function migrateQualityReset(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM maintenance_migrations WHERE name = ?", args: [PURGE_ID] });
  if (done.rows.length) return;

  const legacy = (await db.execute("SELECT token, created_at, summary FROM shared_scouts ORDER BY created_at DESC, token DESC")).rows;
  const aliases: Array<{ sql: string; args: InArgs }> = [];
  for (const row of legacy) {
    const key = legacyScoutKey(String(row.summary));
    if (!key) continue;
    aliases.push({ sql: "INSERT OR IGNORE INTO shared_scout_keys (scout_key, token) VALUES (?, ?)", args: [key, String(row.token)] });
    aliases.push({ sql: "INSERT OR IGNORE INTO shared_scout_aliases (token, scout_key) VALUES (?, ?)", args: [String(row.token), key] });
  }
  // The marker is written only after every alias is persisted; interruption is safe to retry.
  for (let i = 0; i < aliases.length; i += 100) await db.batch(aliases.slice(i, i + 100), "write");
  await db.batch([
    { sql: "DELETE FROM shared_scouts", args: [] },
    { sql: "DELETE FROM scout_replays", args: [] },
    { sql: "DELETE FROM smogon_coverage", args: [] },
    { sql: "DELETE FROM livetour_coverage", args: [] },
    { sql: "DELETE FROM replays", args: [] },
    { sql: "DELETE FROM thread_posts", args: [] },
    { sql: "DELETE FROM alts WHERE source <> 'manual'", args: [] },
    { sql: "INSERT OR IGNORE INTO maintenance_migrations (name, completed_at) VALUES (?, ?)", args: [PURGE_ID, Date.now()] },
  ], "write");
}

/**
 * Base de datos del scouter sobre libSQL: archivo local en desarrollo
 * (file:data/scouter.db) o Turso en producción (TURSO_DATABASE_URL + token).
 */
export async function openDb() {
  const url = process.env.TURSO_DATABASE_URL ?? "file:data/scouter.db";
  if (url.startsWith("file:")) mkdirSync("data", { recursive: true });
  const db: Client = createClient({
    url,
    authToken: process.env.TURSO_AUTH_TOKEN || undefined,
  });
  await db.executeMultiple(SCHEMA);
  await migrateQualityReset(db);

  const all = async (sql: string, args: InArgs = []) => (await db.execute({ sql, args })).rows;

  return {
    async upsertReplays(replays: StoredReplay[]) {
      if (replays.length === 0) return;
      await db.batch(
        replays.map((r) => ({
          sql: `INSERT INTO replays (id, format, uploadtime, p1_name, p2_name, p1_id, p2_id, winner_id, data)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET data = CASE
                  WHEN coalesce(length(json_extract(replays.data, '$.replayUrl')), 0) > coalesce(length(json_extract(excluded.data, '$.replayUrl')), 0)
                  THEN json_set(json_patch(replays.data, excluded.data), '$.replayUrl', json_extract(replays.data, '$.replayUrl'))
                  ELSE json_patch(replays.data, excluded.data) END,
                winner_id = excluded.winner_id`,
          args: [r.id, r.format, r.uploadtime, r.p1Name, r.p2Name, r.p1Id, r.p2Id, r.winnerId, r.data],
        })),
        "write"
      );
    },

    getReplaysByPlayer: (format: string, playerId: string) =>
      all(`SELECT * FROM replays WHERE format = ? AND (p1_id = ? OR p2_id = ?)`, [
        format,
        playerId,
        playerId,
      ]),

    async getReplaysByIds(ids: string[]) {
      if (ids.length === 0) return [];
      const out: any[] = [];
      // IN (...) por tandas para no exceder límites de parámetros
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const q = chunk.map(() => "?").join(",");
        out.push(...(await all(`SELECT * FROM replays WHERE id IN (${q})`, chunk)));
      }
      return out;
    },

    getAlts: (smogonId: string) => all(`SELECT * FROM alts WHERE smogon_id = ?`, [smogonId]),

    /** Discard derived legacy identities once, preserving raw replays and manual aliases. */
    async invalidateLegacyScout(smogonId: string, replaceDerived = false) {
      const sources = replaceDerived ? "'scout', 'pairing-v1', 'pairing-v2', 'pairing-v3'" : "'scout', 'pairing-v1', 'pairing-v2'";
      const legacy = `EXISTS (SELECT 1 FROM alts WHERE smogon_id = ? AND source IN (${sources}))`;
      await db.batch([
        { sql: `DELETE FROM scout_refresh WHERE smogon_id = ? AND (${legacy} OR ?)`, args: [smogonId, smogonId, replaceDerived ? 1 : 0] },
        { sql: `DELETE FROM scout_replays WHERE smogon_id = ? AND ${legacy}`, args: [smogonId, smogonId] },
        { sql: `DELETE FROM smogon_coverage WHERE smogon_id = ? AND ${legacy}`, args: [smogonId, smogonId] },
        { sql: `DELETE FROM alts WHERE smogon_id = ? AND source IN (${sources})`, args: [smogonId] },
      ], "write");
    },

    async addAlts(alts: StoredAlt[]) {
      if (alts.length === 0) return;
      const now = Date.now();
      await db.batch(
        alts.map((a) => ({
          sql: `INSERT OR IGNORE INTO alts (smogon_id, alt_id, alt_name, source, first_seen) VALUES (?, ?, ?, ?, ?)`,
          args: [a.smogonId, a.altId, a.altName, a.source, now],
        })),
        "write"
      );
    },

    getSmogonCoverage: async (smogonId: string, format: string) =>
      (await all(
        `SELECT from_date AS "from", to_date AS "to" FROM smogon_coverage
         WHERE smogon_id = ? AND format = ? ORDER BY from_date`,
        [smogonId, format]
      )) as unknown as DateRange[],

    async getScoutRefresh(smogonId: string, format: string): Promise<ScoutRefresh | null> {
      const rows = await all("SELECT data FROM scout_refresh WHERE smogon_id = ? AND format = ?", [smogonId, format]);
      return rows.length ? JSON.parse(String(rows[0].data)) : null;
    },

    async saveScoutRefresh(smogonId: string, format: string, refresh: ScoutRefresh) {
      await db.execute({
        sql: `INSERT INTO scout_refresh (smogon_id, format, data) VALUES (?, ?, ?)
          ON CONFLICT(smogon_id, format) DO UPDATE SET data = excluded.data
          WHERE json_extract(excluded.data, '$.checkedAt') >= json_extract(scout_refresh.data, '$.checkedAt')
            AND json_extract(excluded.data, '$.from') <= json_extract(scout_refresh.data, '$.from')
            AND json_extract(excluded.data, '$.to') >= json_extract(scout_refresh.data, '$.to')`,
        args: [smogonId, format, JSON.stringify(refresh)],
      });
    },

    /** Agrega un rango y fusiona los solapados/adyacentes en filas mínimas */
    async addSmogonCoverage(smogonId: string, format: string, range: DateRange) {
      const existing = (await all(
        `SELECT from_date AS "from", to_date AS "to" FROM smogon_coverage WHERE smogon_id = ? AND format = ?`,
        [smogonId, format]
      )) as unknown as DateRange[];
      const merged = mergeDateRanges([...existing, range]);
      const now = Date.now();
      await db.batch(
        [
          { sql: `DELETE FROM smogon_coverage WHERE smogon_id = ? AND format = ?`, args: [smogonId, format] },
          ...merged.map((r) => ({
            sql: `INSERT INTO smogon_coverage (smogon_id, format, from_date, to_date, scouted_at) VALUES (?, ?, ?, ?, ?)`,
            args: [smogonId, format, r.from, r.to, now] as InArgs,
          })),
        ],
        "write"
      );
    },

    getScoutReplays: (smogonId: string, format: string) =>
      all(
        `SELECT sr.*, r.uploadtime, r.p1_name, r.p2_name, r.p1_id, r.p2_id, r.winner_id, r.data
         FROM scout_replays sr JOIN replays r ON r.id = sr.replay_id
         WHERE sr.smogon_id = ? AND sr.format = ?`,
        [smogonId, format]
      ),

    async addScoutReplays(rows: ScoutReplayRow[]) {
      if (rows.length === 0) return;
      await db.batch(
        rows.map((row) => ({
          sql: `INSERT OR REPLACE INTO scout_replays (smogon_id, format, replay_id, source, tournament, player_name, won)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [row.smogonId, row.format, row.replayId, row.source, row.tournament, row.playerName, row.won],
        })),
        "write"
      );
    },

    getLivetourCoverage: async (format: string) =>
      (await all(
        `SELECT start_n AS start, end_n AS "end" FROM livetour_coverage WHERE format = ? ORDER BY start_n`,
        [format]
      )) as unknown as NumberRange[],

    async addLivetourCoverage(format: string, range: NumberRange) {
      const existing = (await all(
        `SELECT start_n AS start, end_n AS "end" FROM livetour_coverage WHERE format = ?`,
        [format]
      )) as unknown as NumberRange[];
      const merged = mergeNumberRanges([...existing, range]);
      await db.batch(
        [
          { sql: `DELETE FROM livetour_coverage WHERE format = ?`, args: [format] },
          ...merged.map((r) => ({
            sql: `INSERT INTO livetour_coverage (format, start_n, end_n) VALUES (?, ?, ?)`,
            args: [format, r.start, r.end] as InArgs,
          })),
        ],
        "write"
      );
    },

    /** Posts cacheados de un thread + hasta qué página se leyó */
    async getThreadPosts(threadId: number) {
      const posts = await all(
        `SELECT post_id, page, author, text, links FROM thread_posts WHERE thread_id = ? ORDER BY post_id`,
        [threadId]
      );
      let lastPage = 0;
      for (const p of posts as any[]) if (Number(p.page) > lastPage) lastPage = Number(p.page);
      return { posts, lastPage };
    },

    async addThreadPosts(
      threadId: number,
      posts: Array<{ post_id: number; page: number; author: string; text: string; links: string }>
    ) {
      if (posts.length === 0) return;
      await db.batch(
        posts.map((p) => ({
          sql: `INSERT OR REPLACE INTO thread_posts (thread_id, post_id, page, author, text, links) VALUES (?, ?, ?, ?, ?, ?)`,
          args: [threadId, p.post_id, p.page, p.author, p.text, p.links],
        })),
        "write"
      );
    },

    /** Borra todo lo scouteado de un usuario (alts, equipos, cobertura); se reconstruye al re-scoutear */
    async forgetUser(smogonId: string) {
      await db.batch(
        [
          { sql: `DELETE FROM alts WHERE smogon_id = ?`, args: [smogonId] as InArgs },
          { sql: `DELETE FROM scout_replays WHERE smogon_id = ?`, args: [smogonId] as InArgs },
          { sql: `DELETE FROM smogon_coverage WHERE smogon_id = ?`, args: [smogonId] as InArgs },
          { sql: `DELETE FROM scout_refresh WHERE smogon_id = ?`, args: [smogonId] as InArgs },
        ],
        "write"
      );
    },

    async saveSharedScout(kind: string, summary: string, results: string, smogonId?: string, format?: string, preserveExisting = false): Promise<string> {
      const key = kind === "smogon" && smogonId && format ? scoutKey(smogonId, format) : null;
      if (kind === "smogon" && !key) throw new Error("Smogon scout identity required");
      const freshToken = randomUUID().replace(/-/g, "").slice(0, 12);
      if (key) {
        await db.execute({ sql: "INSERT OR IGNORE INTO shared_scout_keys (scout_key, token) VALUES (?, ?)", args: [key, freshToken] });
        const canonical = await all("SELECT token FROM shared_scout_keys WHERE scout_key = ?", [key]);
        const token = String(canonical[0].token);
        await db.batch([
          { sql: "INSERT OR IGNORE INTO shared_scout_aliases (token, scout_key) VALUES (?, ?)", args: [token, key] },
          { sql: `INSERT INTO shared_scouts (token, created_at, kind, summary, results) VALUES (?, ?, ?, ?, ?)
                  ON CONFLICT(token) ${preserveExisting ? "DO NOTHING" : `DO UPDATE SET created_at = excluded.created_at, kind = excluded.kind,
                  summary = excluded.summary, results = excluded.results`}`, args: [token, Date.now(), kind, summary, results] },
        ], "write");
        return token;
      }
      await db.execute({ sql: "INSERT INTO shared_scouts (token, created_at, kind, summary, results) VALUES (?, ?, ?, ?, ?)", args: [freshToken, Date.now(), kind, summary, results] });
      return freshToken;
    },

    async getSharedScout(token: string) {
      const canonical = await this.resolveSharedScoutToken(token);
      const rows = await all("SELECT * FROM shared_scouts WHERE token = ?", [canonical ?? token]);
      return rows[0] ?? null;
    },

    async resolveSharedScoutToken(token: string): Promise<string | null> {
      const rows = await all(`SELECT k.token FROM shared_scout_aliases a
        JOIN shared_scout_keys k ON k.scout_key = a.scout_key WHERE a.token = ?`, [token]);
      return rows.length ? String(rows[0].token) : null;
    },
  };
}

export type ScouterDb = Awaited<ReturnType<typeof openDb>>;

function mergeDateRanges(ranges: DateRange[]): DateRange[] {
  const sorted = [...ranges].sort((a, b) => a.from.localeCompare(b.from));
  const merged: DateRange[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.from <= addDays(last.to, 1)) {
      if (r.to > last.to) last.to = r.to;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function mergeNumberRanges(ranges: NumberRange[]): NumberRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: NumberRange[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + 1) {
      if (r.end > last.end) last.end = r.end;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
