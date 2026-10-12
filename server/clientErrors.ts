import type { IncomingMessage, ServerResponse } from "node:http";
import { requestAccount } from "./auth";
import { HttpError, json, readJson } from "./http";
import { log } from "./log";

const LIMIT = 20; // reportes por cuenta (o IP) cada 10 minutos
const WINDOW_MS = 10 * 60 * 1000;
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : undefined);

/**
 * POST /api/client-error: el navegador reporta excepciones y scouts fallidos.
 * Quedan en los logs de Render como event "client-error", con la cuenta.
 */
export function createClientErrorApi() {
  const hits = new Map<string, number[]>();
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const body = await readJson(req, 8 * 1024);
      const account = requestAccount(req);
      const key = account?.id ?? req.socket.remoteAddress ?? "?";
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
      if (recent.length >= LIMIT) return json(res, 429, { error: "Demasiados reportes" });
      hits.set(key, [...recent, now]);
      if (hits.size > 5000) hits.clear(); // higiene de memoria
      log("error", "client-error", {
        account: account ? `${account.username} (${account.id})` : undefined,
        kind: text(body.kind, 40),
        message: text(body.message, 1000),
        stack: text(body.stack, 2000),
        context: text(body.context, 2000),
        page: text(body.page, 300),
      });
      return json(res, 200, { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message });
      return json(res, 500, { error: "No se pudo registrar el error" });
    }
  };
}
