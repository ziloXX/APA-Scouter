import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import type { IncomingMessage } from "node:http";
import { readJson } from "../server/http";
import { validateDbBody } from "../server/dbValidation";
import { createDbApi } from "../server/dbApi";
import { replayProxy } from "../server/replayProxy";

function request(body: string, method = "POST", type = "application/json") {
  const req = new PassThrough() as unknown as IncomingMessage;
  req.method = method; req.headers = { "content-type": type };
  queueMicrotask(() => (req as unknown as PassThrough).end(body));
  return req;
}
function response() {
  const headers: Record<string, string> = {};
  return { statusCode: 200, headers, body: "", setHeader(k: string, v: string) { headers[k] = v; }, end(v: string) { this.body = v; } };
}
test("JSON: valid object, malformed/null/array input, method, type and byte limits", async () => {
  assert.deepEqual(await readJson(request('{"name":"á"}')), { name: "á" });
  for (const body of ["", "{", "null", "[]", '"text"']) {
    await assert.rejects(readJson(request(body)), { status: 400 });
  }
  await assert.rejects(readJson(request("{}", "GET")), { status: 405 });
  await assert.rejects(readJson(request("{}", "POST", "text/plain")), { status: 415 });
  await assert.rejects(readJson(request('{"name":"á"}'), 12), { status: 413 });
});
test("DB validates all rows and ranges before any write", () => {
  assert.throws(() => validateDbBody("/replays", { replays: {} }), { status: 400 });
  assert.throws(() => validateDbBody("/smogon-save", { smogonId: "a", format: "gen9ou", coverage: { from: "2024-02-30", to: "2024-03-01" } }), { status: 400 });
  assert.throws(() => validateDbBody("/livetour-save", { format: "gen9ou", coverage: { start: 3, end: 2 } }), { status: 400 });
  assert.throws(() => validateDbBody("/replays-by-ids", { ids: ["a"], playerIds: [null] }), { status: 400 });
  assert.throws(() => validateDbBody("/replays-by-player", { format: "gen9ou", playerId: "alice", excludeIds: [null] }), { status: 400 });
  assert.throws(() => validateDbBody("/replays-by-player", { format: "gen9ou", playerId: "alice", from: "yesterday" }), { status: 400 });
  assert.throws(() => validateDbBody("/replays-by-player", { format: "gen9ou", playerId: "alice", from: 2, to: 1 }), { status: 400 });
  assert.throws(() => validateDbBody("/shared", { summary: [], results: [{ replayId: "a", format: "gen9ou", playerName: "a", opponentName: "b", replayUrl: "javascript:alert(1)", team: [] }] }), { status: 400 });
  validateDbBody("/livetour-save", { format: "gen9ou", replays: [], coverage: { start: 1, end: 3000 } });
});
test("DB rejects invalid input without opening a database and retries failed initialization", async () => {
  let calls = 0;
  const api = createDbApi(async () => { calls++; throw new Error("Simulated connection outage"); });
  const bad = request("null"); bad.url = "/replays";
  const rejected = response(); await api(bad, rejected as any, () => {});
  assert.equal(rejected.statusCode, 400); assert.equal(calls, 0);
  for (const path of ["/thread-posts/get", "/thread-posts/add"]) {
    const req = request('{"threadId":1,"posts":[]}'); req.url = path;
    const res = response(); await api(req, res as any, () => {});
    assert.equal(res.statusCode, 404); assert.equal(calls, 0);
  }
  for (let i = 0; i < 2; i++) {
    const req = request('{"format":"gen9ou"}'); req.url = "/livetour-coverage";
    const res = response(); await api(req, res as any, () => {}); assert.equal(res.statusCode, 500);
  }
  assert.equal(calls, 2);
});
test("proxy distinguishes missing replays from outages; responses are not publicly cached", async (t) => {
  for (const status of [404, 429, 500, 200]) {
    t.mock.method(globalThis, "fetch", async () => new Response(status === 200 ? '{"id":"sample"}' : "missing", { status }));
    const req = request("", "GET"); req.url = "/gen9ou-1.json";
    const res = response(); await replayProxy(req, res as any, () => {});
    assert.equal(res.statusCode, status === 404 || status === 200 ? 200 : 502);
    assert.equal(res.headers["cache-control"], "no-store");
    if (status === 404) assert.equal(res.body, "null");
    t.mock.restoreAll();
  }
});
test("proxy rejects arbitrary paths and redirect/fetch failures", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new Error("network failure"); });
  for (const path of ["//evil.test/x", "/../private", "/gen9ou-1.json"]) {
    const req = request("", "GET"); req.url = path;
    const res = response(); await replayProxy(req, res as any, () => {});
    assert.equal(res.statusCode, path.endsWith(".json") ? 502 : 400);
  }
  assert.equal(mock.mock.callCount(), 1);
});
