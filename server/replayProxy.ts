import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { json } from "./http";

/**
 * Mini-proxy hacia replay.pokemonshowdown.com. El navegador consulta
 * /showdown-replays/<id>.json (mismo origen) y este handler hace el fetch real
 * desde Node. Solo un 404 se transforma en null; una caída del proveedor es
 * un 502 para que el cliente no marque como completo un scout fallido.
 * También sirve para la API pública: /showdown-replays/search.json?user=X&format=Y
 */
export const replayProxy: Connect.NextHandleFunction = async (req, res: ServerResponse) => {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    return json(res, 405, { error: "Usá GET para consultar replays" });
  }
  const path = req.url ?? "";
  if (!/^\/[A-Za-z0-9][A-Za-z0-9-]*\.json(?:\?[^#\r\n]*)?$/.test(path)) {
    return json(res, 400, { error: "Ruta de replay inválida" });
  }
  try {
    const upstream = await fetch(`https://replay.pokemonshowdown.com${path}`, {
      signal: AbortSignal.timeout(20_000), redirect: "error",
    });
    if (upstream.status === 404) {
      await upstream.body?.cancel();
      return json(res, 200, null);
    }
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return json(res, 502, { error: "Showdown no está disponible. Reintentá el scout." });
    }
    return json(res, 200, await upstream.json());
  } catch {
    return json(res, 502, { error: "No se pudo consultar Showdown. Reintentá el scout." });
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
