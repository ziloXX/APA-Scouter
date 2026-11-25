import { createClient, type Client, type InArgs } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { toId } from "../src/lib/normalize";
import { addDays, type ScoutRefresh } from "../src/lib/scoutCache";
import type { AccountStatus } from "../src/lib/account";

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
-- Banco de equipos de APACalc: lee todas las replays de una tier (sin índice sería un barrido de la tabla)
CREATE INDEX IF NOT EXISTS replays_format ON replays (format);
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
CREATE INDEX IF NOT EXISTS scout_replays_format ON scout_replays (format);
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
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT,
  avatar TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  reviewed_by TEXT,
  reviewed_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
-- Claves con las que APACalc (la extensión) lee el banco de equipos, guardadas como hash
CREATE TABLE IF NOT EXISTS calc_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calc_tokens_user ON calc_tokens (user_id);`;

/** Claves de APACalc que se conservan por cuenta (una por navegador vinculado); las más viejas se borran. */
const CALC_TOKENS_PER_USER = 5;

/** Cuenta del Scouter; el id es el id de usuario de Discord. */
export interface Account {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  status: AccountStatus;
  isAdmin: boolean;
  createdAt: number;
  lastLoginAt: number;
  reviewedBy: string | null;
  reviewedAt: number | null;
}

export interface DiscordProfile {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

function toAccount(row: Record<string, unknown>): Account {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: row.display_name == null ? null : String(row.display_name),
    avatar: row.avatar == null ? null : String(row.avatar),
    status: String(row.status) as AccountStatus,
    isAdmin: Number(row.is_admin) === 1,
    createdAt: Number(row.created_at),
    lastLoginAt: Number(row.last_login_at),
    reviewedBy: row.reviewed_by == null ? null : String(row.reviewed_by),
    reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
  };
}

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

/** Purga única: conserva solo alts manuales y alias de links históricos, nunca scouts viejos. */
async function migrateQualityReset(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM maintenance_migrations WHERE name = ?", args: [PURGE_ID] });
  if (done.rows.length) return;

  const legacy = (
    await db.execute("SELECT token, created_at, summary FROM shared_scouts ORDER BY created_at DESC, token DESC")
  ).rows;
  const aliases: Array<{ sql: string; args: InArgs }> = [];
  for (const row of legacy) {
    const key = legacyScoutKey(String(row.summary));
    if (!key) continue;
    aliases.push({
      sql: "INSERT OR IGNORE INTO shared_scout_keys (scout_key, token) VALUES (?, ?)",
      args: [key, String(row.token)],
    });
    aliases.push({
      sql: "INSERT OR IGNORE INTO shared_scout_aliases (token, scout_key) VALUES (?, ?)",
      args: [String(row.token), key],
    });
  }
  // La marca se escribe recién con todos los alias guardados: si se corta, se reintenta sin riesgo.
  for (let i = 0; i < aliases.length; i += 100) await db.batch(aliases.slice(i, i + 100), "write");
  await db.batch(
    [
      { sql: "DELETE FROM shared_scouts", args: [] },
      { sql: "DELETE FROM scout_replays", args: [] },
      { sql: "DELETE FROM smogon_coverage", args: [] },
      { sql: "DELETE FROM livetour_coverage", args: [] },
      { sql: "DELETE FROM replays", args: [] },
      { sql: "DELETE FROM thread_posts", args: [] },
      { sql: "DELETE FROM alts WHERE source <> 'manual'", args: [] },
      {
        sql: "INSERT OR IGNORE INTO maintenance_migrations (name, completed_at) VALUES (?, ?)",
        args: [PURGE_ID, Date.now()],
      },
    ],
    "write",
  );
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
  // Quién hizo cada scout guardado (id de Discord). SQLite no tiene ADD COLUMN IF NOT EXISTS.
  const sharedColumns = (await db.execute("PRAGMA table_info(shared_scouts)")).rows.map((row) => String(row.name));
  if (!sharedColumns.includes("scouted_by")) await db.execute("ALTER TABLE shared_scouts ADD COLUMN scouted_by TEXT");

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
        "write",
      );
    },

    getReplaysByPlayer: (
      format: string,
      playerId: string,
      options: { excludeIds?: string[]; from?: number; to?: number } = {},
    ) =>
      all(
        `SELECT * FROM replays WHERE format = ? AND (p1_id = ? OR p2_id = ?)
        AND id NOT IN (SELECT value FROM json_each(?))
        AND (uploadtime IS NULL OR (uploadtime >= ? AND uploadtime <= ?))`,
        [
          format,
          playerId,
          playerId,
          JSON.stringify(options.excludeIds ?? []),
          options.from ?? -Number.MAX_SAFE_INTEGER,
          options.to ?? Number.MAX_SAFE_INTEGER,
        ],
      ),

    async getReplaysByIds(ids: string[], playerIds?: string[]) {
      if (ids.length === 0 || playerIds?.length === 0) return [];
      const out: any[] = [];
      const playerFilter =
        playerIds === undefined
          ? ""
          : " AND (p1_id IN (SELECT value FROM json_each(?)) OR p2_id IN (SELECT value FROM json_each(?)))";
      // IN (...) por tandas para no exceder límites de parámetros
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const q = chunk.map(() => "?").join(",");
        const args = playerIds === undefined ? chunk : [...chunk, JSON.stringify(playerIds), JSON.stringify(playerIds)];
        out.push(...(await all(`SELECT * FROM replays WHERE id IN (${q})${playerFilter}`, args)));
      }
      return out;
    },

    /** Todas las replays guardadas de una tier y el torneo de las que salieron de un scout (banco de APACalc). */
    async getBankRows(format: string) {
      const [replays, tournaments] = await Promise.all([
        all(`SELECT id, uploadtime, p1_name, p2_name, p1_id, p2_id, winner_id, data FROM replays WHERE format = ?`, [
          format,
        ]),
        all(`SELECT replay_id, tournament FROM scout_replays WHERE format = ? AND tournament IS NOT NULL`, [format]),
      ]);
      return { replays, tournaments };
    },

    getAlts: (smogonId: string) => all(`SELECT * FROM alts WHERE smogon_id = ?`, [smogonId]),

    /** Descarta una vez las identidades derivadas viejas; conserva replays y alts manuales. */
    async invalidateLegacyScout(smogonId: string, replaceDerived = false) {
      const sources = replaceDerived
        ? "'scout', 'pairing-v1', 'pairing-v2', 'pairing-v3'"
        : "'scout', 'pairing-v1', 'pairing-v2'";
      const legacy = `EXISTS (SELECT 1 FROM alts WHERE smogon_id = ? AND source IN (${sources}))`;
      await db.batch(
        [
          {
            sql: `DELETE FROM scout_refresh WHERE smogon_id = ? AND (${legacy} OR ?)`,
            args: [smogonId, smogonId, replaceDerived ? 1 : 0],
          },
          { sql: `DELETE FROM scout_replays WHERE smogon_id = ? AND ${legacy}`, args: [smogonId, smogonId] },
          { sql: `DELETE FROM smogon_coverage WHERE smogon_id = ? AND ${legacy}`, args: [smogonId, smogonId] },
          { sql: `DELETE FROM alts WHERE smogon_id = ? AND source IN (${sources})`, args: [smogonId] },
        ],
        "write",
      );
    },

    async addAlts(alts: StoredAlt[]) {
      if (alts.length === 0) return;
      const now = Date.now();
      await db.batch(
        alts.map((a) => ({
          sql: `INSERT OR IGNORE INTO alts (smogon_id, alt_id, alt_name, source, first_seen) VALUES (?, ?, ?, ?, ?)`,
          args: [a.smogonId, a.altId, a.altName, a.source, now],
        })),
        "write",
      );
    },

    getSmogonCoverage: async (smogonId: string, format: string) =>
      (await all(
        `SELECT from_date AS "from", to_date AS "to" FROM smogon_coverage
         WHERE smogon_id = ? AND format = ? ORDER BY from_date`,
        [smogonId, format],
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
        [smogonId, format],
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
        "write",
      );
    },

    getScoutReplays: (smogonId: string, format: string) =>
      all(
        `SELECT sr.*, r.uploadtime, r.p1_name, r.p2_name, r.p1_id, r.p2_id, r.winner_id, r.data
         FROM scout_replays sr JOIN replays r ON r.id = sr.replay_id
         WHERE sr.smogon_id = ? AND sr.format = ?`,
        [smogonId, format],
      ),

    async addScoutReplays(rows: ScoutReplayRow[]) {
      if (rows.length === 0) return;
      await db.batch(
        rows.map((row) => ({
          sql: `INSERT OR REPLACE INTO scout_replays (smogon_id, format, replay_id, source, tournament, player_name, won)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [row.smogonId, row.format, row.replayId, row.source, row.tournament, row.playerName, row.won],
        })),
        "write",
      );
    },

    getLivetourCoverage: async (format: string) =>
      (await all(`SELECT start_n AS start, end_n AS "end" FROM livetour_coverage WHERE format = ? ORDER BY start_n`, [
        format,
      ])) as unknown as NumberRange[],

    async addLivetourCoverage(format: string, range: NumberRange) {
      const existing = (await all(`SELECT start_n AS start, end_n AS "end" FROM livetour_coverage WHERE format = ?`, [
        format,
      ])) as unknown as NumberRange[];
      const merged = mergeNumberRanges([...existing, range]);
      await db.batch(
        [
          { sql: `DELETE FROM livetour_coverage WHERE format = ?`, args: [format] },
          ...merged.map((r) => ({
            sql: `INSERT INTO livetour_coverage (format, start_n, end_n) VALUES (?, ?, ?)`,
            args: [format, r.start, r.end] as InArgs,
          })),
        ],
        "write",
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
        "write",
      );
    },

    /** scoutedBy: cuenta que hizo el scout; si se conserva un scout existente, también se conserva su autor. */
    async saveSharedScout(
      kind: string,
      summary: string,
      results: string,
      smogonId?: string,
      format?: string,
      preserveExisting = false,
      scoutedBy: string | null = null,
    ): Promise<string> {
      const key = kind === "smogon" && smogonId && format ? scoutKey(smogonId, format) : null;
      if (kind === "smogon" && !key) throw new Error("Smogon scout identity required");
      const freshToken = randomUUID().replace(/-/g, "").slice(0, 12);
      if (key) {
        await db.execute({
          sql: "INSERT OR IGNORE INTO shared_scout_keys (scout_key, token) VALUES (?, ?)",
          args: [key, freshToken],
        });
        const canonical = await all("SELECT token FROM shared_scout_keys WHERE scout_key = ?", [key]);
        const token = String(canonical[0].token);
        await db.batch(
          [
            { sql: "INSERT OR IGNORE INTO shared_scout_aliases (token, scout_key) VALUES (?, ?)", args: [token, key] },
            {
              sql: `INSERT INTO shared_scouts (token, created_at, kind, summary, results, scouted_by) VALUES (?, ?, ?, ?, ?, ?)
                  ON CONFLICT(token) ${
                    preserveExisting
                      ? "DO NOTHING"
                      : `DO UPDATE SET created_at = excluded.created_at, kind = excluded.kind,
                  summary = excluded.summary, results = excluded.results, scouted_by = excluded.scouted_by`
                  }`,
              args: [token, Date.now(), kind, summary, results, scoutedBy],
            },
          ],
          "write",
        );
        return token;
      }
      await db.execute({
        sql: "INSERT INTO shared_scouts (token, created_at, kind, summary, results, scouted_by) VALUES (?, ?, ?, ?, ?, ?)",
        args: [freshToken, Date.now(), kind, summary, results, scoutedBy],
      });
      return freshToken;
    },

    async getSharedScout(token: string) {
      const canonical = await this.resolveSharedScoutToken(token);
      const rows = await all("SELECT * FROM shared_scouts WHERE token = ?", [canonical ?? token]);
      return rows[0] ?? null;
    },

    async resolveSharedScoutToken(token: string): Promise<string | null> {
      const rows = await all(
        `SELECT k.token FROM shared_scout_aliases a
        JOIN shared_scout_keys k ON k.scout_key = a.scout_key WHERE a.token = ?`,
        [token],
      );
      return rows.length ? String(rows[0].token) : null;
    },

    /** Alta o actualización del perfil al loguearse; los admins fijos quedan aprobados y admin. */
    async upsertAccount(profile: DiscordProfile, fixedAdmin: boolean): Promise<Account> {
      const now = Date.now();
      const flag = fixedAdmin ? 1 : 0;
      await db.execute({
        sql: `INSERT INTO users (id, username, display_name, avatar, status, is_admin, created_at, last_login_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name,
                avatar = excluded.avatar, last_login_at = excluded.last_login_at,
                status = CASE WHEN ? = 1 THEN 'approved' ELSE users.status END,
                is_admin = CASE WHEN ? = 1 THEN 1 ELSE users.is_admin END`,
        args: [
          profile.id,
          profile.username,
          profile.displayName,
          profile.avatar,
          fixedAdmin ? "approved" : "pending",
          flag,
          now,
          now,
          flag,
          flag,
        ],
      });
      return (await this.getAccount(profile.id))!;
    },

    async getAccount(id: string): Promise<Account | null> {
      const rows = await all("SELECT * FROM users WHERE id = ?", [id]);
      return rows.length ? toAccount(rows[0]) : null;
    },

    listAccounts: async () => (await all("SELECT * FROM users ORDER BY created_at DESC")).map(toAccount),

    /** Cambia estado/rol; bloquear también corta todas las sesiones abiertas de esa cuenta. */
    async updateAccount(id: string, changes: { status: AccountStatus; isAdmin: boolean }, reviewerId: string) {
      await db.batch(
        [
          {
            sql: "UPDATE users SET status = ?, is_admin = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
            args: [changes.status, changes.isAdmin ? 1 : 0, reviewerId, Date.now(), id],
          },
          ...(changes.status === "blocked"
            ? [
                { sql: "DELETE FROM sessions WHERE user_id = ?", args: [id] },
                { sql: "DELETE FROM calc_tokens WHERE user_id = ?", args: [id] },
              ]
            : []),
        ],
        "write",
      );
      return this.getAccount(id);
    },

    async createSession(tokenHash: string, userId: string, expiresAt: number) {
      const now = Date.now();
      await db.batch(
        [
          { sql: "DELETE FROM sessions WHERE expires_at < ?", args: [now] },
          {
            sql: "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            args: [tokenHash, userId, now, expiresAt],
          },
        ],
        "write",
      );
    },

    async getSessionAccount(tokenHash: string): Promise<Account | null> {
      const rows = await all(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
        [tokenHash, Date.now()],
      );
      return rows.length ? toAccount(rows[0]) : null;
    },

    async deleteSession(tokenHash: string) {
      await db.execute({ sql: "DELETE FROM sessions WHERE token_hash = ?", args: [tokenHash] });
    },

    /** Nueva clave de APACalc; la cuenta conserva solo sus CALC_TOKENS_PER_USER claves más recientes. */
    async createCalcToken(tokenHash: string, userId: string) {
      await db.batch(
        [
          {
            sql: "INSERT INTO calc_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)",
            args: [tokenHash, userId, Date.now()],
          },
          {
            sql: `DELETE FROM calc_tokens WHERE user_id = ? AND token_hash NOT IN (
                    SELECT token_hash FROM calc_tokens WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
            args: [userId, userId, CALC_TOKENS_PER_USER],
          },
        ],
        "write",
      );
    },

    async getCalcTokenAccount(tokenHash: string): Promise<Account | null> {
      const rows = await all(`SELECT u.* FROM calc_tokens c JOIN users u ON u.id = c.user_id WHERE c.token_hash = ?`, [
        tokenHash,
      ]);
      return rows.length ? toAccount(rows[0]) : null;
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
