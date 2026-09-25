import { test } from "node:test";
import assert from "node:assert/strict";
import { applySubstitution, matchedPlayer, substitution } from "../src/lib/pairingEvidence";
import { scoutSmogon } from "../src/lib/smogonScout";
import { SmogonClient } from "../server/smogon";
import { openDb } from "../server/db";

const target = new Set(["mashing"]);
test("legacy migration only removes derived identities and preserves raw replays and manual aliases", async () => {
  const db = await openDb();
  await db.addAlts([
    { smogonId: "mashing", altId: "eduardocarapinga", altName: "Eduardo Carapinga", source: "scout" },
    { smogonId: "mashing", altId: "manual", altName: "Manual", source: "manual" },
    { smogonId: "other", altId: "otheralt", altName: "Other", source: "scout" },
  ]);
  await db.upsertReplays([{ id: "gen2ou-1", format: "gen2ou", uploadtime: 1, p1Name: "Eduardo Carapinga", p1Id: "eduardocarapinga", p2Name: "Other", p2Id: "other", winnerId: "other", data: '{"teams":{"p1":[],"p2":[]}}' }]);
  await db.addScoutReplays([{ smogonId: "mashing", format: "gen2ou", replayId: "gen2ou-1", source: "publica", tournament: null, playerName: "Eduardo Carapinga", won: 0 }]);
  await db.addSmogonCoverage("mashing", "gen2ou", { from: "2020-01-01", to: "2020-01-02" });
  await db.invalidateLegacyScout("mashing");
  assert.deepEqual((await db.getAlts("mashing")).map((a) => a.alt_id), ["manual"]);
  assert.equal((await db.getAlts("other")).length, 1);
  assert.equal((await db.getReplaysByIds(["gen2ou-1"])).length, 1);
  assert.equal((await db.getScoutReplays("mashing", "gen2ou")).length, 0);
  assert.equal((await db.getSmogonCoverage("mashing", "gen2ou")).length, 0);
  await db.addSmogonCoverage("mashing", "gen2ou", { from: "2020-01-01", to: "2020-01-02" });
  await db.invalidateLegacyScout("mashing");
  assert.equal((await db.getSmogonCoverage("mashing", "gen2ou")).length, 1);
});
test("participation alone does not assign a teammate's victory", () => {
  const pairings = [{ left: "Mashing", right: "OmBrArch" }, { left: "Kenix", right: "Nalorium" }];
  assert.equal(matchedPlayer(pairings, target, ["Nalorium", "Eduardo Carapinga"]), null);
  assert.equal(matchedPlayer(pairings, target, ["OmBrArch", "ILoveMashing❤"]), "ILoveMashing❤");
  assert.equal(matchedPlayer([{ left: "Kenix", right: "Nalorium" }], target, ["Nalorium", "Eduardo Carapinga"]), null);
});

test("substitutions require both mentions and explicit direction", () => {
  const text = "Mashing in for Original";
  assert.equal(substitution({ text }), null);
  assert.equal(substitution({ text, mentions: ["Mashing"] }), null);
  assert.equal(substitution({ text: "Mashing and Original played well", mentions: ["Mashing", "Original"] }), null);
  const pairings = applySubstitution([{ left: "Original", right: "OmBrArch" }], { text, mentions: ["Mashing", "Original"] });
  assert.equal(matchedPlayer(pairings, target, ["ILoveMashing❤", "OmBrArch"]), "ILoveMashing❤");
  assert.deepEqual(substitution({ text: "Original replaced by Mashing", mentions: ["Original", "Mashing"] }), { incoming: "Mashing", outgoing: "Original" });
  assert.equal(matchedPlayer(applySubstitution(pairings, { text: "Other in for Mashing", mentions: ["Other", "Mashing"] }), target, ["OmBrArch", "NewAlt"]), null);
});

test("pool fixtures do not identify an unknown player from an ambiguous opponent", () => {
  assert.equal(matchedPlayer([{ left: "Mashing", right: "Bob" }, { left: "Kenix", right: "Bob" }], target, ["Bob", "Eduardo Carapinga"]), null);
});

test("repeated predictions fixtures are one match, not an ambiguous pool", () => {
  assert.equal(matchedPlayer([
    { left: "OmBrArch", right: "Mashing" },
    { left: "Mashing", right: "OmBrArch" },
  ], target, ["OmBrArch", "ILoveMashing❤"]), "ILoveMashing❤");
});

test("thread parsing preserves actual mentions and removes quoted substitutions and replays", async (t) => {
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(`<article class="message--post" data-author="Host" data-content="post-3"><div class="bbWrapper"><blockquote><a class="username" data-user-id="9">Wrong</a> in for Someone https://replay.pokemonshowdown.com/gen2ou-9</blockquote><a class="username" data-user-id="1">Mashing</a> in for <a class="username" data-user-id="2">Original</a></div></article>`));
  const thread = await client.fetchThread(1, 1);
  assert.deepEqual(thread.posts[0].mentions, ["Mashing", "Original"]);
  assert.deepEqual(thread.posts[0].replayLinks, []);
  assert.ok(!thread.posts[0].text.includes("Wrong"));
});

test("full scout rejects Carapinga, ignores legacy cached identity, and accepts verified subs", async (t) => {
  for (const scenario of ["absent", "other-match", "valid", "admin", "sub", "unmentioned-sub", "later-round", "opponent-post"]) {
    let saved: any;
    const searched: string[] = [];
    const legitimate = ["valid", "admin", "sub", "opponent-post"].includes(scenario);
    const player = legitimate ? "ILoveMashing" : "Eduardo Carapinga";
    const opponent = legitimate ? "OmBrArch" : "Nalorium";
    const replay = { id: "gen2ou-1", uploadtime: 1578000000, log: `|player|p1|${opponent}|\n|player|p2|${player}|\n|win|${player}` };
    const post = (author: string, text: string, links: string[] = [], mentions: string[] = []) => ({ author, text, replayLinks: links, mentions, page: 1, postId: 2 });
    const posts = [post("Host", scenario === "absent" ? "Kenix vs Nalorium" : scenario.includes("sub") ? "Original vs OmBrArch" : "Mashing vs OmBrArch\nKenix vs Nalorium")];
    if (scenario === "valid") {
      posts[0].text += "\nPredictions Format\nMashing vs OmBrArch\nKenix vs Nalorium";
      posts.push(post("violet river", "https://replay.pokemonshowdown.com/smogtours-gen3ou-775591 won vs hellpowna gg"));
      posts.push(post("GLFGno7", "won a tough mu vs vani through lucking his snorlax, mb man"));
    }
    if (scenario === "admin") {
      posts.push(post("Host", "regarding Other vs Third from last round, this is a coinflip"));
      posts.push(post("Host", "Coinflips:\n Act:\n Other vs Third\n Fourth vs Fifth\n Sixth vs Seventh\n Eighth vs Ninth"));
    }
    if (scenario.includes("sub")) posts.push(post("Host", "Mashing in for Original", [], scenario === "sub" ? ["Mashing", "Original"] : []));
    if (scenario === "later-round") posts.push(post("Host", "Week 2\nKenix vs Nalorium"));
    posts.push(post(scenario === "opponent-post" ? "OmBrArch" : "Mashing", "carapinga", ["https://replay.pokemonshowdown.com/gen2ou-1"]));
    const reply = (data: unknown) => new Response(JSON.stringify(data));
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      const path = String(input), body = init?.body ? JSON.parse(init.body) : {};
      if (path.endsWith("/scout-cache")) return reply({ alts: [{ alt_id: "eduardocarapinga", alt_name: "Eduardo Carapinga", source: "scout" }], coverage: [{ from: "2020-01-01", to: "2020-01-05" }], scoutReplays: [] });
      if (path.endsWith("/search-posts")) return reply({ hits: body.users ? [{ title: "GSC PL V - Week 1", threadId: 1, postUrl: "https://www.smogon.com/forums/posts/2/" }] : [] });
      if (path.endsWith("/post")) return reply(posts[posts.length - 1]);
      if (path.endsWith("/thread")) return reply({ title: "GSC PL V", posts, lastPage: 1 });
      if (path.includes("search.json")) { searched.push(path); return reply([]); }
      if (path.endsWith(".json")) return reply(replay);
      if (path.endsWith("/replays-by-player")) return reply({ replays: [] });
      if (path.endsWith("/smogon-save")) { saved = body; return reply({ ok: true }); }
      if (path.endsWith("/thread-posts/add")) return reply({ ok: true });
      throw new Error(`Unexpected ${path}`);
    });
    const result = await scoutSmogon({ smogonUser: "Mashing", alts: [], format: "gen2ou", from: "2020-01-01", to: "2020-01-05" }, () => {}, { cancelled: false });
    assert.equal(result.length, legitimate ? 1 : 0, scenario);
    assert.ok(!saved.alts.some((a: any) => a.altId === "eduardocarapinga"), scenario);
    assert.ok(!searched.some((url) => url.includes("eduardocarapinga")), scenario);
    t.mock.restoreAll();
  }
});

test("PKMN Master keeps the BlazingDark pairing across later coinflip decisions", async (t) => {
  let saved: any;
  const reply = (v: unknown) => new Response(JSON.stringify(v));
  const replay = { id: "gen1ou-2680479732", uploadtime: 1790000000, log: "|player|p1|BlazingDark|\n|player|p2|pkmn master shane|\n|win|pkmn master shane" };
  const otherReplay = { id: "gen1ou-2368242924", uploadtime: 1790000000, log: "|player|p1|Laroxyl|\n|player|p2|vitrioll|\n|win|Laroxyl" };
  const posts = [
    { author: "Host", postId: 1, page: 1, text: "RBY Summer Seasonal\nBlazingDark vs PKMN Master™\nOther vs Third\nFourth vs Fifth\nSixth vs Seventh\nEighth vs Ninth", replayLinks: [] },
    { author: "Host", postId: 2, page: 1, text: "regarding Other vs Third from last round, i granted act when it should have been a coinflip", replayLinks: [] },
    { author: "Host", postId: 3, page: 1, text: "Coinflips:\n Act:\n Other vs Third\n Fourth vs Fifth\n Sixth vs Seventh\n Eighth vs Ninth", replayLinks: [] },
    { author: "PKMN Master™", postId: 4, page: 2, text: "won v Bd", replayLinks: ["https://replay.pokemonshowdown.com/gen1ou-2680479732"] },
  ];
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const path = String(input), body = init?.body ? JSON.parse(init.body) : {};
    if (path.endsWith("/scout-cache")) return reply({ alts: [], coverage: [], scoutReplays: [] });
    if (path.endsWith("/search-posts")) return reply({ hits: body.users ? [
      { title: "RBY Summer Seasonal #8: Round 2", threadId: 1, postUrl: "https://www.smogon.com/forums/posts/4/" },
      { title: "Other Cup - Week 1", threadId: 2, postUrl: "https://www.smogon.com/forums/posts/4/" },
    ] : [] });
    if (path.endsWith("/post")) return reply(posts[3]);
    if (path.endsWith("/thread")) return reply(body.threadId === 1
      ? { title: "RBY Summer Seasonal", posts, lastPage: 2 }
      : { title: "Other Cup", posts: [
        { author: "Host", postId: 5, page: 1, text: "Bracket 1\nVlTRIOL vs Laroxyl", replayLinks: [] },
        { author: "Host", postId: 6, page: 1, text: "Bracket 2\nLaroxyl vs PKMN Master™", replayLinks: [] },
        { author: "Laroxyl", postId: 7, page: 1, text: "Won vs vitriol ggs", replayLinks: ["https://replay.pokemonshowdown.com/gen1ou-2368242924"] },
      ], lastPage: 1 });
    if (path.endsWith(".json")) return reply(path.includes("2368242924") ? otherReplay : replay);
    if (path.includes("search.json")) return reply([]);
    if (path.endsWith("/replays-by-player")) return reply({ replays: [] });
    if (path.endsWith("/thread-posts/add") || path.endsWith("/smogon-save")) { if (path.endsWith("/smogon-save")) saved = body; return reply({ ok: true }); }
    throw new Error(`Unexpected ${path}`);
  });
  const result = await scoutSmogon({ smogonUser: "PKMN Master™", alts: [], format: "gen1ou", from: "2026-09-01", to: "2026-09-30" }, () => {}, { cancelled: false });
  assert.equal(result.length, 1);
  assert.equal(result[0].playerName, "pkmn master shane");
  assert.ok(saved.alts.some((a: any) => a.altId === "pkmnmastershane"));
  assert.ok(!saved.alts.some((a: any) => a.altId === "vitrioll"));
});
