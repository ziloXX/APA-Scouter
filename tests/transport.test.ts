import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { gunzipSync } from "node:zlib";
import { json } from "../server/http";

test("large JSON uses negotiated gzip without changing data or private caching", async (t) => {
  const payload = { posts: Array.from({ length: 100 }, (_, n) => ({ n, text: "Tournament replay evidence ".repeat(30) })) };
  const original = Buffer.from(JSON.stringify(payload));
  const server = createServer((_req, res) => { void json(res, 200, payload); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as { port: number };
  for (const [encoding, compressed] of [["gzip", true], ["br, gzip;q=0.5", true], ["gzip;q=0, *;q=1", false], ["identity", false], ["*;q=0.5", true]]) {
    const response = await new Promise<{ headers: any; body: Buffer }>((resolve, reject) => {
      const req = request({ hostname: "127.0.0.1", port: address.port, headers: { "accept-encoding": String(encoding) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      });
      req.on("error", reject); req.end();
    });
    assert.equal(response.headers["content-encoding"], compressed ? "gzip" : undefined);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers.vary, "Accept-Encoding");
    assert.equal(Number(response.headers["content-length"]), response.body.length);
    assert.deepEqual(compressed ? gunzipSync(response.body) : response.body, original);
    if (compressed) assert.ok(response.body.length < original.length / 4);
  }
});
