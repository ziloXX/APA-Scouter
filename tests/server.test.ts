import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

test("production HTTP entrypoint: health, access key, JSON errors and isolated database", { timeout: 15000 }, async (t) => {
  const child = spawn(process.execPath, [".test-build/app.cjs"], {
    env: { ...process.env, PORT: "0", APA_ACCESS_KEY: "local-test-key", TURSO_DATABASE_URL: "file::memory:", TURSO_AUTH_TOKEN: "", SMOGON_ACCOUNTS: "", SMOGON_USER: "", SMOGON_PASS: "", SMOGON_RELAY_URL: "", SMOGON_RELAY_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null) { const closed = once(child, "exit"); child.kill(); await closed; }
  });
  const port = await new Promise<string>((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (data) => {
      out += String(data); const m = out.match(/localhost:(\d+)/); if (m) resolve(m[1]);
    });
    child.on("error", reject);
    child.on("exit", (code) => reject(new Error(`Server exited ${code}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  const headers = { "x-apa-key": "local-test-key", "content-type": "application/json" };
  const post = (path: string, body: unknown) => fetch(base + "/api/db" + path, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await fetch(base + "/api/ping")).status, 200);
  assert.equal((await fetch(base + "/api/access")).status, 401);
  assert.equal((await fetch(base + "/api/access", { headers })).status, 200);
  assert.equal((await fetch(base + "/api/db/forget", { headers })).status, 405);
  assert.equal((await fetch(base + "/api/unknown", { headers })).status, 404);
  assert.equal((await post("/replays", { replays: null })).status, 400);
  const row = { id: "fixture-1", format: "gen9ou", p1Name: "Alice", p2Name: "Bob", p1Id: "alice", p2Id: "bob", winnerId: null, uploadtime: 1, data: '{"teams":{"p1":[],"p2":[]}}' };
  assert.equal((await post("/livetour-save", { format: "gen9ou", replays: [row], coverage: { start: 2, end: 1 } })).status, 400);
  assert.deepEqual(await (await post("/replays-by-ids", { ids: [row.id] })).json(), { replays: [] });
  const saved = await post("/livetour-save", { format: "gen9ou", replays: [row], coverage: { start: 1, end: 1 } });
  assert.equal(saved.status, 200, await saved.text());
  const data = await (await post("/replays-by-ids", { ids: [row.id] })).json();
  assert.equal(data.replays.length, 1);
  assert.equal(data.replays[0].p1_name, "Alice");
});
