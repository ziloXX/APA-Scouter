import type { Client, InArgs, InStatement } from "@libsql/client";
import type { PurgeSummary } from "../src/lib/account";

/**
 * Último uso de cada scout de Smogon (rival + tier) y purga de los que nadie
 * usa hace meses, para cuando la base se acerca al límite gratuito de Turso.
 * La vista previa y la purga usan las mismas condiciones: se borra exactamente
 * lo que se mostró.
 */
export const STORAGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS scout_usage (
  smogon_id TEXT NOT NULL,
  format TEXT NOT NULL,
  last_used_at INTEGER NOT NULL,
  PRIMARY KEY (smogon_id, format)
);`;

const USAGE_MIGRATION = "2026-10-12-scout-usage";

/** Scouts sin uso desde el corte (ms). */
const STALE = "SELECT smogon_id, format FROM scout_usage WHERE last_used_at < ?";
const IS_STALE = (alias: string) =>
  `EXISTS (SELECT 1 FROM scout_usage u WHERE u.smogon_id = ${alias}.smogon_id AND u.format = ${alias}.format AND u.last_used_at < ?)`;
const STALE_SHARED_TOKENS = `SELECT k.token FROM shared_scout_keys k JOIN scout_usage u
  ON k.scout_key = 'smogon:' || u.smogon_id || ':' || u.format WHERE u.last_used_at < ?`;
/** Alts derivadas de jugadores sin ningún scout reciente (las manuales se conservan siempre). */
const STALE_ALTS = `source <> 'manual' AND smogon_id IN (SELECT smogon_id FROM scout_usage WHERE last_used_at < ?)
  AND smogon_id NOT IN (SELECT smogon_id FROM scout_usage WHERE last_used_at >= ?)`;
/**
 * Replays que quedan sin uso: subidas antes del corte, que no usa ningún scout
 * que se conserva y fuera de la cobertura de Live Tours (que las da por bajadas).
 */
const ORPHAN_REPLAYS = `r.uploadtime IS NOT NULL AND r.uploadtime < ?
  AND NOT EXISTS (SELECT 1 FROM scout_replays sr WHERE sr.replay_id = r.id AND NOT ${IS_STALE("sr")})
  AND NOT EXISTS (SELECT 1 FROM livetour_coverage c WHERE c.format = r.format
    AND r.id GLOB 'smogtours-' || c.format || '-[0-9]*'
    AND CAST(substr(r.id, length(c.format) + 12) AS INTEGER) BETWEEN c.start_n AND c.end_n)`;

export interface StorageStats {
  /** Bytes en uso (sin páginas libres) */
  usedBytes: number | null;
}

export function createStorage(db: Client) {
  const one = async (sql: string, args: InArgs) =>
    Number(Object.values((await db.execute({ sql, args })).rows[0])[0] ?? 0);

  return {
    /** Una vez: estima el último uso de los scouts existentes con lo que ya había en la base. */
    async migrateUsage() {
      const done = await db.execute({
        sql: "SELECT 1 FROM maintenance_migrations WHERE name = ?",
        args: [USAGE_MIGRATION],
      });
      if (done.rows.length) return;
      const keyUser = "substr(k.scout_key, 8, instr(substr(k.scout_key, 8), ':') - 1)";
      const keyTier = "substr(substr(k.scout_key, 8), instr(substr(k.scout_key, 8), ':') + 1)";
      const upsertMax =
        "ON CONFLICT(smogon_id, format) DO UPDATE SET last_used_at = max(last_used_at, excluded.last_used_at)";
      await db.batch(
        [
          `INSERT INTO scout_usage (smogon_id, format, last_used_at)
             SELECT smogon_id, format, max(scouted_at) FROM smogon_coverage WHERE true GROUP BY smogon_id, format ${upsertMax}`,
          `INSERT INTO scout_usage (smogon_id, format, last_used_at)
             SELECT ${keyUser}, ${keyTier}, max(s.created_at) FROM shared_scout_keys k JOIN shared_scouts s ON s.token = k.token
             WHERE k.scout_key LIKE 'smogon:%:%' GROUP BY k.scout_key ${upsertMax}`,
          // Sin ninguna fecha: se toma como usado hoy (nunca se purga algo por falta de dato)
          {
            sql: "INSERT OR IGNORE INTO scout_usage SELECT DISTINCT smogon_id, format, ? FROM scout_replays",
            args: [Date.now()],
          },
          {
            sql: "INSERT OR IGNORE INTO scout_usage SELECT smogon_id, format, ? FROM scout_refresh",
            args: [Date.now()],
          },
          {
            sql: "INSERT OR IGNORE INTO maintenance_migrations (name, completed_at) VALUES (?, ?)",
            args: [USAGE_MIGRATION, Date.now()],
          },
        ],
        "write",
      );
    },

    async touchScout(smogonId: string, format: string) {
      await db.execute({
        sql: `INSERT INTO scout_usage (smogon_id, format, last_used_at) VALUES (?, ?, ?)
              ON CONFLICT(smogon_id, format) DO UPDATE SET last_used_at = excluded.last_used_at`,
        args: [smogonId, format, Date.now()],
      });
    },

    async storageStats(): Promise<StorageStats> {
      try {
        const pages = await one("PRAGMA page_count", []);
        const size = await one("PRAGMA page_size", []);
        const free = await one("PRAGMA freelist_count", []);
        return { usedBytes: (pages - free) * size };
      } catch {
        return { usedBytes: null }; // el proveedor no expone los PRAGMA
      }
    },

    async purgePreview(cutoff: number): Promise<PurgeSummary> {
      const cutSec = Math.floor(cutoff / 1000);
      const replayBytes = await one(`SELECT coalesce(sum(length(r.data)), 0) FROM replays r WHERE ${ORPHAN_REPLAYS}`, [
        cutSec,
        cutoff,
      ]);
      const sharedBytes = await one(
        `SELECT coalesce(sum(length(results) + length(summary)), 0) FROM shared_scouts WHERE token IN (${STALE_SHARED_TOKENS})`,
        [cutoff],
      );
      const threadBytes = await one("SELECT coalesce(sum(length(text) + length(links)), 0) FROM thread_posts", []);
      return {
        cutoff,
        scouts: await one(`SELECT count(*) FROM (${STALE})`, [cutoff]),
        scoutReplays: await one(`SELECT count(*) FROM scout_replays sr WHERE ${IS_STALE("sr")}`, [cutoff]),
        sharedScouts: await one(`SELECT count(*) FROM shared_scouts WHERE token IN (${STALE_SHARED_TOKENS})`, [cutoff]),
        derivedAlts: await one(`SELECT count(*) FROM alts WHERE ${STALE_ALTS}`, [cutoff, cutoff]),
        replays: await one(`SELECT count(*) FROM replays r WHERE ${ORPHAN_REPLAYS}`, [cutSec, cutoff]),
        threadPosts: await one("SELECT count(*) FROM thread_posts", []),
        approxBytes: replayBytes + sharedBytes + threadBytes,
      };
    },

    /**
     * Borra en una sola transacción. Los links compartidos conservan su alias:
     * al abrirlos dicen que el scout fue vaciado y espera una nueva búsqueda.
     */
    async purge(cutoff: number): Promise<PurgeSummary> {
      const preview = await this.purgePreview(cutoff);
      const cutSec = Math.floor(cutoff / 1000);
      const statements: InStatement[] = [
        // Las replays primero: su condición mira scout_replays antes de que se borre
        { sql: `DELETE FROM replays AS r WHERE ${ORPHAN_REPLAYS}`, args: [cutSec, cutoff] },
        { sql: `DELETE FROM shared_scouts WHERE token IN (${STALE_SHARED_TOKENS})`, args: [cutoff] },
        { sql: `DELETE FROM alts WHERE ${STALE_ALTS}`, args: [cutoff, cutoff] },
        ...["scout_replays", "smogon_coverage", "scout_refresh"].map((table) => ({
          sql: `DELETE FROM ${table} AS t WHERE ${IS_STALE("t")}`,
          args: [cutoff],
        })),
        { sql: "DELETE FROM scout_usage WHERE last_used_at < ?", args: [cutoff] },
        { sql: "DELETE FROM thread_posts", args: [] },
      ];
      await db.batch(statements, "write");
      return preview;
    },
  };
}
