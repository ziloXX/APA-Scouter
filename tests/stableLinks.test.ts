import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@libsql/client";
import { openDb } from "../server/db";
import { validateDbBody } from "../server/dbValidation";

test("one-time purge removes old data, keeps manual alts and historic links, then aliases resolve the fresh scout", async () => {
  const previous = process.env.TURSO_DATABASE_URL;
  const url = `file:.test-build/stable-${randomUUID()}.db`;
  process.env.TURSO_DATABASE_URL = url;
  const seed = createClient({ url });
  try {
    await seed.executeMultiple(`
      CREATE TABLE shared_scouts (token TEXT PRIMARY KEY, created_at INTEGER NOT NULL, kind TEXT NOT NULL, summary TEXT NOT NULL, results TEXT NOT NULL);
      CREATE TABLE alts (smogon_id TEXT, alt_id TEXT, alt_name TEXT, source TEXT, first_seen INTEGER, PRIMARY KEY (smogon_id, alt_id));
    `);
    await openDb(); // Create all tables, then simulate a pre-reset database on the next startup.
    await seed.execute("DELETE FROM maintenance_migrations");
    const summary = JSON.stringify([{ label: "Rival (Smogon)", value: "Feaniix" }, { label: "Tier", value: "gen5ou" }]);
    await seed.batch([
      { sql: "INSERT INTO shared_scouts VALUES (?, ?, ?, ?, ?)", args: ["cfb724566c30", 1, "scout", summary, '[{"bad":true}]'] },
      { sql: "INSERT INTO shared_scouts VALUES (?, ?, ?, ?, ?)", args: ["3b72ef92987c", 2, "scout", summary, '[{"bad":true}]'] },
      { sql: "INSERT INTO alts VALUES (?, ?, ?, ?, ?)", args: ["feaniix", "known", "Known", "manual", 1] },
      { sql: "INSERT INTO alts VALUES (?, ?, ?, ?, ?)", args: ["feaniix", "wrong", "Wrong", "pairing-v3", 1] },
      { sql: "INSERT INTO replays VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", args: ["old-1", "gen5ou", 1, "A", "B", "a", "b", "a", "{}"] },
      { sql: "INSERT INTO scout_replays VALUES (?, ?, ?, ?, ?, ?, ?)", args: ["feaniix", "gen5ou", "old-1", "post", null, "A", 1] },
      { sql: "INSERT INTO smogon_coverage VALUES (?, ?, ?, ?, ?)", args: ["feaniix", "gen5ou", "2020-01-01", "2020-01-02", 1] },
      { sql: "INSERT INTO livetour_coverage VALUES (?, ?, ?)", args: ["gen5ou", 1, 2] },
      { sql: "INSERT INTO thread_posts VALUES (?, ?, ?, ?, ?, ?)", args: [1, 1, 1, "host", "old post", "[]"] },
    ], "write");
    const db = await openDb();
    assert.equal(await db.getSharedScout("cfb724566c30"), null);
    assert.equal(await db.getSharedScout("3b72ef92987c"), null);
    assert.deepEqual((await db.getAlts("feaniix")).map((row: any) => row.alt_id), ["known"]);
    for (const table of ["shared_scouts", "replays", "scout_replays", "smogon_coverage", "livetour_coverage", "thread_posts"]) {
      assert.equal(Number((await seed.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0].n), 0, table);
    }
    assert.equal(await db.resolveSharedScoutToken("cfb724566c30"), "3b72ef92987c");
    const token = await db.saveSharedScout("smogon", summary, '[{"fresh":true}]', "Feaniix", "gen5ou");
    assert.equal(token, "3b72ef92987c");
    assert.equal((await db.getSharedScout("cfb724566c30") as any)?.results, '[{"fresh":true}]');
    assert.equal((await db.getSharedScout("cfb724566c30") as any)?.token, token);
    assert.equal(await db.saveSharedScout("smogon", summary, '[{"newer":true}]', "feaniix", "gen5ou"), token);
    assert.equal((await db.getSharedScout(token) as any)?.results, '[{"newer":true}]');
    assert.equal(await db.saveSharedScout("smogon", summary, '[{"staleViewer":true}]', "feaniix", "gen5ou", true), token);
    assert.equal((await db.getSharedScout(token) as any)?.results, '[{"newer":true}]', "copying an existing link must not overwrite the latest scout");
    const reopened = await openDb();
    assert.equal((await reopened.getSharedScout(token) as any)?.results, '[{"newer":true}]');
    const refresh = { from: "2020-01-01", to: "2026-09-25", checkedAt: Date.now(), threads: [] };
    await reopened.saveScoutRefresh("feaniix", "gen5ou", refresh);
    assert.deepEqual(await reopened.getScoutRefresh("feaniix", "gen5ou"), refresh);
    await reopened.saveScoutRefresh("feaniix", "gen5ou", { ...refresh, to: "2020-01-02", checkedAt: refresh.checkedAt + 1 });
    assert.deepEqual(await reopened.getScoutRefresh("feaniix", "gen5ou"), refresh, "a narrower historical scout must not replace the latest full checkpoint");
    assert.equal(await reopened.saveSharedScout("smogon", summary.replace("gen5ou", "gen9ou"), "[]", "Feaniix", "gen9ou") === token, false);
  } finally {
    seed.close();
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = previous;
  }
});

test("shared Smogon scout requires explicit matching identity", () => {
  const summary = [{ label: "Rival (Smogon)", value: "Feaniix" }, { label: "Tier", value: "gen5ou" }];
  const good = { kind: "smogon", smogonId: "feaniix", format: "gen5ou", summary, results: [] };
  assert.doesNotThrow(() => validateDbBody("/shared", good));
  assert.throws(() => validateDbBody("/shared", { ...good, smogonId: "kcnd" }), { status: 400 });
  assert.throws(() => validateDbBody("/shared", { ...good, format: "gen9ou" }), { status: 400 });
  assert.throws(() => validateDbBody("/shared", { ...good, smogonId: undefined }), { status: 400 });
});
