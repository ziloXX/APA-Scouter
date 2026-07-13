import type { Connect } from "vite";
import type { ServerResponse } from "node:http";

/**
 * Mini-proxy hacia replay.pokemonshowdown.com. El navegador consulta
 * /showdown-replays/<id>.json (mismo origen) y este handler hace el fetch real
 * desde Node. Las replays inexistentes devuelven 200 con "null" en vez de un
 * 404 sin CORS, así la consola del navegador queda limpia.
 * También sirve para la API pública: /showdown-replays/search.json?user=X&format=Y
 */
export const replayProxy: Connect.NextHandleFunction = async (req, res: ServerResponse) => {
  try {
    const upstream = await fetch(`https://replay.pokemonshowdown.com${req.url}`);
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "public, max-age=3600");
    res.end(upstream.ok ? await upstream.text() : "null");
  } catch {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end("null");
  }
};

/** Parsea SMOGON_ACCOUNTS="user1:pass1,user2:pass2" (con fallback a cuenta única) */
export function parseAccounts(
  env: Record<string, string | undefined>
): Array<{ user: string; pass: string }> {
  const accounts = (env.SMOGON_ACCOUNTS ?? "")
    .split(",")
    .map((pair) => {
      const sep = pair.indexOf(":");
      return sep > 0
        ? { user: pair.slice(0, sep).trim(), pass: pair.slice(sep + 1).trim() }
        : null;
    })
    .filter((a): a is { user: string; pass: string } => a !== null);
  if (accounts.length === 0 && env.SMOGON_USER) {
    accounts.push({ user: env.SMOGON_USER, pass: env.SMOGON_PASS ?? "" });
  }
  return accounts;
}
