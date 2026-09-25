import { test } from "node:test";
import assert from "node:assert/strict";
import { SmogonClient } from "../server/smogon";
import { scoutSmogon } from "../src/lib/smogonScout";

test("concurrent Smogon reads share one login instead of racing session cookies", async (t) => {
  let logins = 0;
  t.mock.method(globalThis, "fetch", async (input: any) => {
    if (String(input).endsWith("/login/")) return new Response('<input name="_xfToken" value="fixture">');
    if (String(input).endsWith("/login/login")) {
      logins++;
      return new Response("ok", { headers: { "set-cookie": "xf_user=fixture; Path=/" } });
    }
    return new Response('<article class="message--post"><div class="bbWrapper">readable</div></article>');
  });
  const client = new SmogonClient("fixture", "fixture");
  const posts = await Promise.all([1, 2, 3].map((n) => client.fetchPost(`https://www.smogon.com/forums/posts/${n}/`)));
  assert.equal(logins, 1);
  assert.ok(posts.every((p) => p.text === "readable"));
});

test("Smogon refuses cross-origin redirects before forwarding session cookies", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any) => {
    urls.push(String(input));
    return new Response(null, { status: 302, headers: { location: "https://untrusted.invalid/collect" } });
  });
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  await assert.rejects(client.fetchPost("https://www.smogon.com/forums/posts/1/"), /destino no permitido/);
  assert.deepEqual(urls, ["https://www.smogon.com/forums/posts/1/"]);
});
test("Smogon pagination uses the logical Smogon URL, even when Response.url is a relay", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    urls.push(String(input));
    if (urls.length === 1) return new Response('<input name="_xfToken" value="fixture">');
    if (init.method === "POST") {
      const html = Array.from({ length: 10 }, (_, i) => `<div class="block-row"><div class="contentRow-title"><a href="threads/1/post-${i + 1}">Title</a></div></div>`).join("");
      const res = new Response(html);
      Object.defineProperty(res, "url", { value: "https://relay.invalid/forums/search/search?type=post" });
      return res;
    }
    return new Response("");
  });
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  assert.equal((await client.searchPosts({ keywords: "sample", maxPages: 2 })).length, 10);
  assert.equal(urls.length, 3);
  assert.equal(urls[2], "https://www.smogon.com/forums/search/search?type=post&page=2");
});
test("Smogon HTTP errors do not become empty successful pages", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("upstream unavailable", { status: 503 }));
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  await assert.rejects(client.fetchPost("https://www.smogon.com/forums/posts/1/"), /HTTP 503/);
});
test("thread reader treats maxPages as a batch size after page 60", async (t) => {
  const pages: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: any) => {
    const page = Number(String(input).match(/page-(\d+)/)?.[1]);
    pages.push(page);
    return new Response(`<div class="pageNav-page">62</div><article class="message--post" data-author="Host" data-content="post-${page}"><div class="bbWrapper">page ${page}</div></article>`);
  });
  const client = new SmogonClient("fixture", "fixture");
  t.mock.method(client, "ensureLogin", async () => {});
  const thread = await client.fetchThread(1, 2, 61);
  assert.deepEqual(pages, [61, 62]);
  assert.deepEqual(thread.posts.map((p) => p.page), [61, 62]);
});

test("scout continues a long thread beyond page 60 without a false warning", async (t) => {
  let saved: any;
  const requests: number[] = [];
  const reply = (v: unknown) => new Response(JSON.stringify(v));
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const path = String(input), body = init?.body ? JSON.parse(init.body) : {};
    if (path.endsWith("/scout-cache")) return reply({ alts: [], coverage: [], scoutReplays: [{ replay_id: "cached", player_name: "Mashing", p1_name: "Mashing", p2_name: "Bob", data: '{"teams":{"p1":[],"p2":[]}}', won: 1 }] });
    if (path.endsWith("/search-posts")) return reply({ hits: body.users ? [{ title: "Long Cup - Week 1", threadId: 1, postUrl: "https://www.smogon.com/forums/posts/1/" }] : [] });
    if (path.endsWith("/post")) return reply({ text: "", replayLinks: [] });
    if (path.endsWith("/thread")) { requests.push(body.fromPage); return reply({ title: "Long Cup", lastPage: 88, posts: [{ author: "Host", postId: body.fromPage, page: body.fromPage === 1 ? 60 : 88, text: "", replayLinks: [] }] }); }
    if (path.endsWith("/thread-posts/add") || path.endsWith("/smogon-save")) { if (path.endsWith("/smogon-save")) saved = body; return reply({ ok: true }); }
    if (path.includes("search.json")) return reply([]);
    if (path.endsWith("/replays-by-player")) return reply({ replays: [] });
    throw new Error(`Unexpected ${path}`);
  });
  await scoutSmogon({ smogonUser: "Mashing", alts: [], format: "gen2ou", from: "2020-01-01", to: "2020-01-05" }, () => {}, { cancelled: false });
  assert.deepEqual(requests, [1, 61]);
  assert.ok(saved.coverage);
});
test("Smogon incomplete post/replay fetches preserve retryable coverage", async (t) => {
  for (const failure of ["post", "replay"]) {
    let saved: any;
    const reply = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      const path = String(input); const body = init?.body ? JSON.parse(init.body) : {};
      if (path.endsWith("/scout-cache")) return reply({ alts: [], coverage: [], scoutReplays: [{ replay_id: "cached", player_name: "Alice", p1_name: "Alice", p2_name: "Bob", data: '{"teams":{"p1":[],"p2":[]}}', won: 1 }] });
      if (path.endsWith("/search-posts")) return reply({ hits: failure === "post" && body.users ? [{ title: "Sample", postUrl: "https://www.smogon.com/forums/posts/1/", threadId: null }] : [] });
      if (path.endsWith("/post")) return reply({ error: "unavailable" }, 502);
      if (path.includes("search.json")) return reply(failure === "replay" ? [{ id: "gen9ou-2", uploadtime: 1578000000 }] : []);
      if (path.endsWith(".json")) return reply({ error: "unavailable" }, 502);
      if (path.endsWith("/replays-by-player")) return reply({ replays: [] });
      if (path.endsWith("/smogon-save")) { saved = body; return reply({ ok: true }); }
      throw new Error(`Unexpected request ${path}`);
    });
    const result = await scoutSmogon({ smogonUser: "Alice", alts: [], format: "gen9ou", from: "2020-01-01", to: "2020-01-05" }, () => {}, { cancelled: false });
    assert.equal(result.length, 1); assert.equal(saved.coverage, null);
    t.mock.restoreAll();
  }
});
