/** Deterministic end-to-end Smogon scout comparison; never contacts production. */
import { build } from "esbuild";
import { createClient } from "@libsql/client";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const BASE = "ee0fd11e8c173420d13dc96e559c6f6a410a10ec";
const root = process.cwd();
mkdirSync(resolve(".test-build"), { recursive: true });
const work = mkdtempSync(resolve(".test-build/smogon-benchmark-"));
const baseline = join(work, "baseline");
mkdirSync(baseline);
const archive = join(work, "baseline.tar");
execFileSync("git", ["archive", "--format=tar", "-o", archive, BASE]);
execFileSync("tar", ["-xf", archive, "-C", baseline]);

for (const [label, directory] of [["anterior", baseline], ["optimizada", root]]) {
  await build({ entryPoints: [join(directory, "src/lib/smogonScout.ts")], outfile: join(work, `${label}-scout.cjs`), bundle: true, platform: "node", format: "cjs" });
  await build({ entryPoints: [join(directory, "server/main.ts")], outfile: join(work, `${label}-server.cjs`), bundle: true, platform: "node", format: "cjs", external: ["@libsql/client"] });
}
const require = createRequire(import.meta.url);
const scout = {
  anterior: require(join(work, "anterior-scout.cjs")).scoutSmogon,
  optimizada: require(join(work, "optimizada-scout.cjs")).scoutSmogon,
};

const format = "gen5ou";
const player = "Feaniix";
const uploadtime = Date.parse("2026-06-15T12:00:00Z") / 1000;
const ids = Array.from({ length: 18 }, (_, n) => `gen5ou-8500${String(n).padStart(2, "0")}`);
const species = ["Garchomp", "Rotom-Wash", "Ferrothorn", "Dragonite", "Excadrill", "Tyranitar"];
function replay(id, index) {
  const lines = ["|player|p1|Feaniix|", "|player|p2|Cow|", "|start"];
  for (const slot of ["p1", "p2"]) for (const mon of species) lines.push(`|poke|${slot}|${mon}, M`);
  lines.push("|switch|p1a: Garchomp|Garchomp, M|100/100", "|switch|p2a: Garchomp|Garchomp, M|100/100");
  for (let n = 0; n < 14; n++) {
    const mon = species[n % species.length];
    lines.push(`|turn|${n + 1}`, `|switch|p1a: ${mon}|${mon}, M|100/100`, `|move|p1a: ${mon}|Earthquake|p2a: Garchomp`, `|move|p2a: Garchomp|Dragon Claw|p1a: ${mon}`);
  }
  lines.push(`|win|${index < 6 || index % 2 ? "Cow" : "Feaniix"}`);
  return { id, format, uploadtime, players: ["Feaniix", "Cow"], log: lines.join("\n") };
}
const replays = new Map(ids.map((id, index) => [id, replay(id, index)]));
const threads = Array.from({ length: 6 }, (_, index) => {
  const threadId = 8000 + index;
  const title = `BW Cup 2026 #${index + 1} - Round 4`;
  const link = `https://replay.pokemonshowdown.com/${ids[index]}`;
  const posts = [
    { author: "Host", postId: 1, page: 1, text: "Round 4\nFeaniix vs Cow", evidenceText: "Round 4\n**Feaniix** vs Cow", replayLinks: [] },
    { author: "Cow", postId: 2, page: 1, text: "won vs Feaniix gg", replayLinks: [link] },
  ];
  for (let n = 3; n <= 62; n++) posts.push({ author: `Member${n}`, postId: n, page: 1,
    text: `Round ${index + 1} notes for other competitors. ${(`Analysis and schedule ${n} · `).repeat(20)}`,
    replayLinks: [] });
  return { threadId, title, posts, ownPostUrl: `https://www.smogon.com/forums/posts/${9000 + index}/`, link };
});
const hits = threads.map((thread) => ({ threadId: thread.threadId, title: thread.title,
  postUrl: thread.ownPostUrl, date: "2026-06-15T12:00:00Z", author: player, snippet: "Played vs Cow" }));
const threadById = new Map(threads.map((thread) => [thread.threadId, thread]));
const threadByPost = new Map(threads.map((thread) => [thread.ownPostUrl, thread]));
const summary = [
  { label: "Rival (Smogon)", value: player }, { label: "Tier", value: format },
  { label: "Fechas", value: "2026-06-01 → 2026-07-31" },
];
const params = { smogonUser: player, alts: [], format, from: "2026-06-01", to: "2026-07-31" };
const nativeFetch = globalThis.fetch;

async function startServer(label, dbFile) {
  const child = spawn(process.execPath, [join(work, `${label}-server.cjs`)], {
    cwd: root,
    env: { ...process.env, PORT: "0", TURSO_DATABASE_URL: `file:${dbFile.replaceAll("\\", "/")}`,
      TURSO_AUTH_TOKEN: "", APA_ACCESS_KEY: "", SMOGON_ACCOUNTS: "", SMOGON_USER: "", SMOGON_PASS: "",
      SMOGON_RELAY_URL: "", SMOGON_RELAY_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = await new Promise((resolvePort, reject) => {
    let output = "", errors = "";
    child.stdout.on("data", (data) => { output += String(data); const match = output.match(/localhost:(\d+)/); if (match) resolvePort(`http://127.0.0.1:${match[1]}`); });
    child.stderr.on("data", (data) => { errors += String(data); });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Server ${label} exited ${code}: ${errors}`)));
  });
  return { child, base };
}

const metrics = () => ({ requests: 0, requestBytes: 0, responseBytes: 0, byRoute: {} });
function addMetric(target, route, sent, received) {
  target.requests++;
  target.requestBytes += sent;
  target.responseBytes += received;
  const item = target.byRoute[route] ??= { requests: 0, requestBytes: 0, responseBytes: 0 };
  item.requests++;
  item.requestBytes += sent;
  item.responseBytes += received;
}
function mockFetch(base, measure, pending) {
  return async (input, init = {}) => {
    const path = String(input), bodyText = String(init.body ?? "");
    const body = bodyText ? JSON.parse(bodyText) : {};
    if (path.startsWith("/api/db/")) {
      const promise = nativeFetch(base + path, init);
      pending.add(promise);
      try {
        const response = await promise;
        addMetric(measure, path.split("?")[0], Buffer.byteLength(bodyText), Number(response.headers.get("content-length") ?? 0));
        return response;
      } finally { pending.delete(promise); }
    }
    let value, route;
    if (path.endsWith("/search-posts")) { route = "Smogon search-posts"; value = { hits: body.users ? hits : [] }; }
    else if (path.endsWith("/post")) { route = "Smogon post"; const thread = threadByPost.get(body.url); if (!thread) throw new Error(`Unknown post ${body.url}`); value = { text: "gg vs Cow", replayLinks: [thread.link] }; }
    else if (path.endsWith("/thread")) { route = "Smogon thread"; const thread = threadById.get(body.threadId); if (!thread) throw new Error(`Unknown thread ${body.threadId}`); value = { title: thread.title, posts: thread.posts, lastPage: 1 }; }
    else if (path.includes("search.json")) { route = "Showdown search"; value = path.includes("user=feaniix") ? ids.map((id) => ({ id, uploadtime })) : []; }
    else if (path.endsWith(".json")) { route = "Showdown replay"; value = replays.get(path.split("/").at(-1).slice(0, -5)) ?? null; }
    else throw new Error(`Unexpected ${path}`);
    const json = JSON.stringify(value);
    addMetric(measure, route, Buffer.byteLength(bodyText), Buffer.byteLength(json));
    return new Response(json, { headers: { "content-type": "application/json" } });
  };
}

async function dbUsage(dbFile) {
  const db = createClient({ url: `file:${dbFile.replaceAll("\\", "/")}` });
  const one = async (sql) => (await db.execute(sql)).rows[0];
  const usage = {
    physicalBytes: statSync(dbFile).size,
    pageCount: Number((await db.execute("PRAGMA page_count")).rows[0].page_count),
    pageSize: Number((await db.execute("PRAGMA page_size")).rows[0].page_size),
    replayCount: Number((await one("SELECT count(*) AS count FROM replays")).count),
    scoutReplayCount: Number((await one("SELECT count(*) AS count FROM scout_replays")).count),
    threadPostCount: Number((await one("SELECT count(*) AS count FROM thread_posts")).count),
    threadPayloadBytes: Number((await one("SELECT coalesce(sum(length(text) + length(links)), 0) AS size FROM thread_posts")).size),
    sharedCount: Number((await one("SELECT count(*) AS count FROM shared_scouts")).count),
  };
  db.close();
  return usage;
}

function normalize(results) {
  return results.map((row) => ({ id: row.replayId, player: row.playerName, opponent: row.opponentName,
    won: row.won, team: row.team, source: row.source })).sort((a, b) => a.id.localeCompare(b.id));
}
async function runOne(label, trial) {
  const dbFile = join(work, `${label}-${trial}.db`);
  const { child, base } = await startServer(label, dbFile);
  const phases = [];
  const pending = new Set();
  try {
    for (const phase of ["cold", "warm"]) {
      const measure = metrics();
      const warnings = [];
      globalThis.fetch = mockFetch(base, measure, pending);
      const started = performance.now();
      const teams = await scout[label](params, (entry) => { if (entry.kind === "warn") warnings.push(entry.text); }, { cancelled: false });
      const scoutMs = performance.now() - started;
      if (warnings.length) throw new Error(`${label} ${phase}: ${warnings.join("; ")}`);
      const shared = await globalThis.fetch("/api/db/shared", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "smogon", smogonId: "feaniix", format, summary, results: teams }) });
      if (!shared.ok) throw new Error(`${label} ${phase}: shared HTTP ${shared.status}: ${await shared.text()}`);
      await shared.json();
      await Promise.allSettled([...pending]); // old thread-post writes are intentionally fire-and-forget
      phases.push({ phase, scoutMs, totalMs: performance.now() - started, teams: normalize(teams), measure });
    }
  } finally {
    globalThis.fetch = nativeFetch;
    if (child.exitCode === null) { const closed = once(child, "exit"); child.kill(); await closed; }
  }
  return { label, trial, phases, db: await dbUsage(dbFile) };
}

const trials = [];
for (let trial = 1; trial <= 3; trial++) {
  const order = trial % 2 ? ["anterior", "optimizada"] : ["optimizada", "anterior"];
  for (const label of order) trials.push(await runOne(label, trial));
}
const reference = JSON.stringify(trials[0].phases[0].teams);
for (const trial of trials) for (const phase of trial.phases) {
  if (phase.teams.length !== 18 || JSON.stringify(phase.teams) !== reference) {
    throw new Error(`Result mismatch in ${trial.label} ${trial.trial} ${phase.phase}: ${phase.teams.length} teams`);
  }
}
const median = (values) => [...values].sort((a, b) => a - b)[1];
const summaryByVersion = {};
for (const label of ["anterior", "optimizada"]) {
  const subset = trials.filter((trial) => trial.label === label);
  summaryByVersion[label] = {
    coldScoutMs: median(subset.map((trial) => trial.phases[0].scoutMs)),
    warmScoutMs: median(subset.map((trial) => trial.phases[1].scoutMs)),
    coldTotalMs: median(subset.map((trial) => trial.phases[0].totalMs)),
    warmTotalMs: median(subset.map((trial) => trial.phases[1].totalMs)),
    coldResponseBytes: median(subset.map((trial) => trial.phases[0].measure.responseBytes)),
    warmResponseBytes: median(subset.map((trial) => trial.phases[1].measure.responseBytes)),
    coldRequestBytes: median(subset.map((trial) => trial.phases[0].measure.requestBytes)),
    warmRequestBytes: median(subset.map((trial) => trial.phases[1].measure.requestBytes)),
    dbPhysicalBytes: median(subset.map((trial) => trial.db.physicalBytes)),
    threadPostCount: median(subset.map((trial) => trial.db.threadPostCount)),
    threadPayloadBytes: median(subset.map((trial) => trial.db.threadPayloadBytes)),
    replayCount: median(subset.map((trial) => trial.db.replayCount)),
    sharedCount: median(subset.map((trial) => trial.db.sharedCount)),
    detailed: subset.map((trial) => ({ trial: trial.trial, phases: trial.phases.map(({ phase, scoutMs, totalMs, measure }) => ({ phase, scoutMs, totalMs, measure })), db: trial.db })),
  };
}
console.log(JSON.stringify({ baseline: BASE, fixture: { threads: threads.length, postsPerThread: threads[0].posts.length,
  replays: ids.length, teams: trials[0].phases[0].teams.length, range: `${params.from}..${params.to}`, player, format },
  results: summaryByVersion }, null, 2));
