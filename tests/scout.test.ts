import { test } from "node:test";
import assert from "node:assert/strict";
import { scoutLiveTour } from "../src/lib/scout";
import { createAuthFetch } from "../src/lib/authFetch";
import { parseReplayLog } from "../src/lib/parser";
import { computeUsage } from "../src/lib/usage";
import { computeDateGaps } from "../src/lib/scoutCache";

const params = { format: "gen9ou", start: 1, end: 2, usernames: ["Alice"] };
const log = "|player|p1|Alice\n|player|p2|Bob\n|poke|p1|Pikachu, M\n|switch|p1a: Pika|Pikachu, M|100/100\n|move|p1a: Pika|Thunderbolt|p2a: Bob\n|win|Alice";
const replay = { id: "smogtours-gen9ou-1", log, uploadtime: 1000000000 };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

test("failed replay never marks coverage; a successful complete range does", async (t) => {
  for (const fail of [true, false]) {
    let saved: any;
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      if (input.endsWith("/livetour-coverage")) return reply({ coverage: [] });
      if (input.endsWith("/livetour-save")) { saved = JSON.parse(init.body); return reply({ ok: true }); }
      if (input.endsWith("-1.json")) return reply(replay);
      return fail ? reply({ error: "outage" }, 502) : reply(null);
    });
    if (fail) {
      await assert.rejects(scoutLiveTour(params, () => {}), /1 replays/);
      assert.equal(saved.coverage, null);
    } else {
      const teams = await scoutLiveTour(params, () => {});
      assert.equal(teams.length, 1); assert.equal(teams[0].won, true);
      assert.deepEqual(saved.coverage, { start: 1, end: 2 });
    }
    t.mock.restoreAll();
  }
});
test("covered numbers are downloaded again when cache read fails", async (t) => {
  let downloads = 0;
  t.mock.method(globalThis, "fetch", async (input: any) => {
    if (input.endsWith("/livetour-coverage")) return reply({ coverage: [{ start: 1, end: 2 }] });
    if (input.endsWith("/replays-by-ids")) return reply({ error: "DB offline" }, 500);
    if (input.endsWith("/livetour-save")) return reply({ ok: true });
    downloads++; return input.endsWith("-1.json") ? reply(replay) : reply(null);
  });
  const teams = await scoutLiveTour(params, () => {});
  assert.equal(downloads, 2); assert.equal(teams.length, 1);
});
test("cancelled scans do not save coverage", async (t) => {
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (input: any) => {
    if (input.endsWith("/livetour-save")) writes++;
    return reply({ coverage: [] });
  });
  await scoutLiveTour(params, () => {}, { cancelled: true });
  assert.equal(writes, 0);
});
test("auth wrapper preserves headers and never sends key to another origin", async () => {
  const seen: RequestInit[] = [];
  const fetcher = createAuthFetch(async (_input, init) => { seen.push(init!); return reply({}); }, "https://apa.test", () => "test-only-key");
  await fetcher("/api/access", { headers: new Headers({ "x-test": "ok" }) });
  await fetcher(new Request("https://apa.test/api/access", { headers: { "x-request": "ok" } }));
  await fetcher("//elsewhere.test/api/access");
  await fetcher("https://elsewhere.test/api/access");
  assert.equal(new Headers(seen[0].headers).get("x-test"), "ok");
  assert.equal(new Headers(seen[1].headers).get("x-request"), "ok");
  assert.equal(new Headers(seen[1].headers).get("x-apa-key"), "test-only-key");
  assert.equal(new Headers(seen[2].headers).has("x-apa-key"), false);
  assert.equal(new Headers(seen[3].headers).has("x-apa-key"), false);
});
test("parser and usage preserve revealed moves and unknown results", () => {
  const parsed = parseReplayLog(log);
  assert.deepEqual(parsed.teams.p1[0].moves, ["Thunderbolt"]);
  const ditto = parseReplayLog("|poke|p1|Ditto\n|switch|p1a: Ditto|Ditto|100/100\n|-transform|p1a: Ditto|p2a: Pikachu\n|move|p1a: Ditto|Thunderbolt|p2a: Pikachu");
  assert.deepEqual(ditto.teams.p1[0].moves, []);
  const base = { replayId: "1", replayUrl: "", format: "gen9ou", playerName: "Alice", opponentName: "Bob", team: parsed.teams.p1 };
  const usage = computeUsage([{ ...base, won: true }, base], 1);
  assert.equal(usage[0].usagePct, 100); assert.equal(usage[0].winPct, 100);
  assert.deepEqual(computeDateGaps({ from: "2020-01-01", to: "2020-01-10" }, [{ from: "2020-01-02", to: "2020-01-09" }]), [{ from: "2020-01-01", to: "2020-01-01" }, { from: "2020-01-10", to: "2020-01-10" }]);
});
