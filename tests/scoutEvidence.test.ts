import { test } from "node:test";
import assert from "node:assert/strict";
import { scoutSmogon, seriesOf } from "../src/lib/smogonScout";
import { SmogonClient } from "../server/smogon";
import { storedToScoutedTeam } from "../src/lib/scoutCache";
import { inferIdentity, pairingTimeline, resultBlocks, substitution } from "../src/lib/pairingEvidence";
import { validateDbBody } from "../server/dbValidation";
import { openDb } from "../server/db";

const privateUrl = "https://replay.pokemonshowdown.com/gen5ou-2648151201-951p2viq3o5mr3j5dme5r1nkrhooghwpw?p2";
test("an explicitly named different replay opponent cannot become the target", () => {
  assert.deepEqual(inferIdentity([{ left: "Feaniix", right: "Cow" }], new Set(["feaniix"]),
    { author: "Cow", text: "won vs Zentrox Boost ggs" },
    [{ players: { p1: "Cow", p2: "Zentrox Boost" }, winner: "Cow" }]), []);
});
test("ordinary pairing posts skip substitution name comparisons", () => {
  const mentions = ["Feaniix", "Cow"];
  Object.defineProperty(mentions, Symbol.iterator, { value: () => { throw new Error("Unexpected name comparisons"); } });
  assert.equal(substitution({ text: "Feaniix vs Cow", mentions }), null);
});
test("substitution announcements do not compile regexes for every mention pair", (t) => {
  const OriginalRegExp = RegExp;
  const mentions = Array.from({ length: 40 }, (_, i) => `Player${i}`);
  let compiled = 0;
  t.mock.method(globalThis, "RegExp", new Proxy(OriginalRegExp, {
    construct(target, args) {
      assert.ok(++compiled <= mentions.length * 4, "quadratic name comparison");
      return Reflect.construct(target, args);
    },
  }));
  assert.deepEqual(substitution({ text: "Player1 in for Player2", mentions }), { incoming: "Player1", outgoing: "Player2" });
});
test("tournament reconstruction separates editions and recognizes split finals and pool notes", () => {
  assert.equal(seriesOf("Retro Cup of Pokémon 2023 - Quarter Finals [TB @ post #37]"), "Retro Cup of Pokémon 2023");
  assert.equal(seriesOf("BW OU Winter Seasonal #5: Grand Finals [256-man Won by 3d]"), "BW OU Winter Seasonal #5");
  assert.equal(seriesOf("BW World Cup I - Pools [Tiebreak @ Post #224]"), "BW World Cup I");
  assert.notEqual(seriesOf("ADPL Week 5"), seriesOf("ADPL IX - Week 5"));
});
const post = (author: string, text: string, replayLinks: string[] = [], extra = {}) =>
  ({ author, text, replayLinks, page: 1, postId: 1, ...extra });

async function fixtureScout(t: any, posts: any[], replays: Record<string, any>, cachedAlts: any[] = []) {
  let saved: any;
  const reply = (v: unknown) => new Response(JSON.stringify(v));
  const fetched: string[] = [];
  const obsoleteWrites: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const path = String(input), body = init?.body ? JSON.parse(init.body) : {};
    if (path.endsWith("/scout-cache")) return reply({ alts: cachedAlts, coverage: [], scoutReplays: [] });
    if (path.endsWith("/search-posts")) return reply({ hits: body.users ? [{ title: "BW Cup XII - Round 4", threadId: 3784248, postUrl: "https://www.smogon.com/forums/posts/11038944/" }] : [] });
    if (path.endsWith("/post")) return reply(posts.at(-1));
    if (path.endsWith("/thread")) return reply({ title: "BW Cup XII - Round 4", posts, lastPage: 1 });
    if (path.includes("search.json")) { fetched.push(path); return reply([]); }
    if (path.endsWith(".json")) { fetched.push(path); return reply(replays[path.split("/").at(-1)!.replace(/\.json$/, "")] ?? null); }
    if (path.endsWith("/replays-by-player")) return reply({ replays: [] });
    if (path.endsWith("/smogon-save")) { saved = body; return reply({ ok: true }); }
    if (path.endsWith("/thread-posts/add")) { obsoleteWrites.push(path); return reply({ ok: true }); }
    throw new Error(`Unexpected ${path}`);
  });
  const results = await scoutSmogon({ smogonUser: "Feaniix", alts: [], format: "gen5ou", from: "2026-06-01", to: "2026-07-31" }, () => {}, { cancelled: false });
  assert.deepEqual(obsoleteWrites, [], "thread text must not be stored without a reader");
  return { results, saved, fetched };
}

test("Cow's extension win cannot turn Zentrox Boost into Feaniix", async (t) => {
  const { results, saved, fetched } = await fixtureScout(t, [
    post("Host", "Round 4\nFeaniix vs Cow", [], { evidenceText: "Round 4\n**Feaniix** vs Cow" }),
    post("Cow", "won for the extension gg", ["https://replay.pokemonshowdown.com/smogtours-gen5ou-949651"]),
  ], { "smogtours-gen5ou-949651": { id: "smogtours-gen5ou-949651", log: "|player|p1|Cow|\n|player|p2|Zentrox Boost|\n|win|Cow" } },
  [{ alt_id: "zentroxboost", alt_name: "Zentrox Boost", source: "pairing-v2" }]);
  assert.equal(results.length, 0);
  assert.ok(!saved.alts.some((a: any) => a.altId === "zentroxboost"));
  assert.ok(!fetched.some((p) => p.includes("user=zentroxboost")));
});

test("a conflicting series winner blocks inference even without an extension keyword", async (t) => {
  const { results } = await fixtureScout(t, [
    post("Host", "Round 4\nFeaniix vs Cow", [], { evidenceText: "Round 4\n**Feaniix** vs Cow" }),
    post("Cow", "won ggs", ["https://replay.pokemonshowdown.com/gen5ou-1"]),
  ], { "gen5ou-1": { id: "gen5ou-1", log: "|player|p1|Cow|\n|player|p2|Wrong alt|\n|win|Cow" } });
  assert.equal(results.length, 0);
});

test("private replay URL survives results and the stored scout", async (t) => {
  const { results, saved } = await fixtureScout(t, [
    post("Host", "Round 4\nFeaniix vs Durk27"),
    post("Durk27", "won against feaniix", [privateUrl, privateUrl.split("?")[0]]),
  ], { "gen5ou-2648151201-951p2viq3o5mr3j5dme5r1nkrhooghwpw": { id: "gen5ou-2648151201", log: "|player|p1|feaniix|\n|player|p2|Durk27|\n|win|Durk27" } });
  assert.equal(results[0].replayUrl, privateUrl);
  const row = saved.replays[0];
  assert.equal(storedToScoutedTeam({ ...row, p1_name: row.p1Name, p2_name: row.p2Name, player_name: "feaniix" }, "gen5ou")?.replayUrl, privateUrl);
});

test("Smogon extraction keeps bolds and the private link including perspective", async (t) => {
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(`<article class="message--post" data-author="Host" data-content="post-1"><div class="bbWrapper"><b><a>Feaniix</a></b> vs Cow<br><a href="${privateUrl}">replay</a></div></article>`));
  const thread = await client.fetchThread(1, 1);
  assert.equal((thread.posts[0] as any).evidenceText, "**Feaniix** vs Cow\n" + privateUrl);
  assert.deepEqual(thread.posts[0].replayLinks, [privateUrl]);
});

test("Smogon duplicate links retain the richer private URL", async (t) => {
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(`<article class="message--post" data-author="Host"><div class="bbWrapper"><a href="${privateUrl.split("?")[0]}">short</a><br><a href="${privateUrl}">full</a></div></article>`));
  const thread = await client.fetchThread(1, 1);
  assert.deepEqual(thread.posts[0].replayLinks, [privateUrl]);
});

test("an extension can identify the target in its previous round, not the current fixture", async (t) => {
  const { results } = await fixtureScout(t, [
    post("Host", "Round 3\nFeaniix vs Cow", [], { evidenceText: "Round 3\nFeaniix vs **Cow**" }),
    post("Host", "Round 4\nOther vs Cow"),
    post("Cow", "won for the extension gg", ["https://replay.pokemonshowdown.com/gen5ou-1"]),
  ], { "gen5ou-1": { id: "gen5ou-1", log: "|player|p1|Cow|\n|player|p2|Real Feaniix alt|\n|win|Cow" } });
  assert.deepEqual(results.map((r) => r.playerName), ["Real Feaniix alt"]);
});

test("BO3 winner can lose a game, and a third party may report the series", () => {
  const games = ["Cow", "Real alt", "Real alt"].map((winner) => ({ players: { p1: "Cow", p2: "Real alt" }, winner }));
  assert.deepEqual(inferIdentity([{ left: "Feaniix", right: "Cow", winner: "Feaniix" }], new Set(["feaniix"]), { author: "Manager", text: "Feaniix won against Cow" }, games), ["Real alt"]);
});

test("a player's predictions cannot establish pairings when the host only posted an image", () => {
  const { history } = pairingTimeline([
    post("Host", "Round 4\nBracket attached as an image"),
    post("Fan", "Feaniix vs Cow", [], { evidenceText: "**Feaniix** vs Cow" }),
  ], "Cup - Round 4", ["gen5ou"]);
  assert.deepEqual(history, []);
});

test("pool result blocks bind each set of links to its named opponent", () => {
  const blocks = resultBlocks(post("Cow", "won vs Other\nhttps://replay.pokemonshowdown.com/gen5ou-1\nwon vs Feaniix\nhttps://replay.pokemonshowdown.com/gen5ou-2", ["https://replay.pokemonshowdown.com/gen5ou-1", "https://replay.pokemonshowdown.com/gen5ou-2"]));
  assert.equal(blocks.length, 2);
  const fixtures = [{ left: "Other", right: "Cow" }, { left: "Feaniix", right: "Cow" }];
  const games = [{ players: { p1: "Cow", p2: "New alt" }, winner: "Cow" }];
  assert.deepEqual(inferIdentity(fixtures, new Set(["feaniix"]), blocks[0], games, new Set(["cow"])), []);
  assert.deepEqual(inferIdentity(fixtures, new Set(["feaniix"]), blocks[1], games, new Set(["cow"])), ["New alt"]);
});

test("predictions do not override host winners and old-round subs do not change the current round", () => {
  const { timeline, history } = pairingTimeline([
    post("Host", "Round 3\nFeaniix vs Cow", [], { evidenceText: "Round 3\n**Feaniix** vs Cow\nPredictions Format\nFeaniix vs Cow" }),
    post("Fan", "Round 3\nFeaniix vs Cow", [], { evidenceText: "Round 3\nFeaniix vs **Cow**" }),
    post("Host", "Round 4\nFeaniix vs NewOpp"),
    post("Host", "Round 3\nSub in for Feaniix", [], { mentions: ["Sub", "Feaniix"] }),
  ], "Cup - Round 3", ["gen5ou"]);
  assert.equal(timeline[1].pairings[0].winner, "Feaniix");
  assert.equal(history.find((p) => p.round === "round:3")?.left, "Sub");
  assert.equal(timeline.at(-1)?.pairings[0].left, "Feaniix");
});

test("sharing accepts a private replay's full URL and rejects foreign URLs", () => {
  const result = { replayId: "gen5ou-2648151201", replayUrl: privateUrl, format: "gen5ou", playerName: "Feaniix", opponentName: "Durk27", team: [], leads: ["Tyranitar"] };
  assert.doesNotThrow(() => validateDbBody("/shared", { kind: "scout", summary: [], results: [result] }));
  assert.throws(() => validateDbBody("/shared", { kind: "scout", summary: [], results: [{ ...result, replayUrl: "https://example.com/gen5ou-1" }] }));
});

test("a later public replay update never erases its saved private access code", async () => {
  const db = await openDb();
  const row = { id: "gen5ou-1", format: "gen5ou", uploadtime: 1, p1Name: "A", p2Name: "B", p1Id: "a", p2Id: "b", winnerId: "a", data: JSON.stringify({ teams: { p1: [], p2: [] }, replayUrl: "https://replay.pokemonshowdown.com/gen5ou-1-secret?p2" }) };
  await db.upsertReplays([row]);
  await db.upsertReplays([{ ...row, data: JSON.stringify({ teams: { p1: [], p2: [] }, replayUrl: "https://replay.pokemonshowdown.com/gen5ou-1", leads: { p1: ["Tyranitar"], p2: [] } }) }]);
  const stored = JSON.parse(String((await db.getReplaysByIds(["gen5ou-1"]))[0].data));
  assert.equal(stored.replayUrl, "https://replay.pokemonshowdown.com/gen5ou-1-secret?p2");
  assert.deepEqual(stored.leads.p1, ["Tyranitar"]);
});
