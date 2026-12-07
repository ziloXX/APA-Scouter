import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, extname, resolve, sep } from "node:path";
import { replayProxy, parseAccounts } from "./replayProxy";
import { createSmogonApi } from "./api";
import { createDbApi, lazyDb } from "./dbApi";
import { createBankApi } from "./bankApi";
import { createSuperbank } from "./superbank";
import { sendBody } from "./http";
import { authSummary, createAuth, readAuthConfig, requestAccount } from "./auth";
import { createClientErrorApi } from "./clientErrors";
import { log } from "./log";

/**
 * Servidor standalone de APA Scouter para producción.
 * Sirve el build de Vite (dist/) y monta los mismos middlewares que usa el dev
 * server: proxy de replays, API de Smogon (pool de cuentas) y API de la DB.
 *
 * Variables de entorno (.env): SMOGON_ACCOUNTS, PORT (default 8080) y las de
 * login (DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL,
 * ADMIN_DISCORD_IDS, AUTH_DISABLED; ver server/auth.ts).
 * Correr con: npm run build && npm run build:server && npm start
 */
const PORT = Number(process.env.PORT ?? 8080);
const DIST = resolve("dist");

const getDb = lazyDb();
const authConfig = readAuthConfig(process.env);
const authGate = createAuth(authConfig, getDb);
const smogonApi = createSmogonApi(parseAccounts(process.env));
const bankApi = createBankApi(getDb);
const superbank = createSuperbank(getDb);
const dbApi = createDbApi(
  getDb,
  (format) => {
    bankApi.invalidate(format);
    superbank.invalidate(format);
  },
  superbank,
);
const clientErrorApi = createClientErrorApi();

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

const noNext = () => {};

// Límite por cuenta para las búsquedas en Smogon (el recurso escaso del pool de
// cuentas): invisible para uso normal, frena abusos. Por cuenta y no por IP:
// el primer x-forwarded-for lo puede falsificar el cliente.
// Un solo scout de un jugador activo hace 10-15 búsquedas (una por serie de
// torneo + menciones): el tope es anti-abuso, no debe frenar el uso normal.
const SEARCH_LIMIT = Number(process.env.SEARCH_LIMIT ?? 150); // búsquedas por ventana
const SEARCH_WINDOW_MS = 10 * 60 * 1000;
const searchHits = new Map<string, number[]>();
function searchAllowed(key: string): boolean {
  const now = Date.now();
  const hits = (searchHits.get(key) ?? []).filter((t) => now - t < SEARCH_WINDOW_MS);
  if (hits.length >= SEARCH_LIMIT) return false;
  hits.push(now);
  searchHits.set(key, hits);
  if (searchHits.size > 5000) searchHits.clear(); // higiene de memoria
  return true;
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = req.url ?? "/";
  const path = url.split("?")[0];
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "same-origin");

  // Monitoreo: queda registrado todo pedido a la API que falla en el server o tarda más de 15 s
  const startedAt = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - startedAt;
    if (path.startsWith("/api/") && (res.statusCode >= 500 || ms > 15_000)) {
      log(res.statusCode >= 500 ? "error" : "warn", "api-request", {
        path,
        status: res.statusCode,
        ms,
        account: requestAccount(req)?.id,
      });
    }
  });

  // Ping siempre abierto (lo usa el pinger que mantiene el server despierto)
  if (path === "/api/ping") {
    res.setHeader("content-type", "application/json");
    return res.end('{"ok":true}');
  }

  // Login, panel de admin y control de acceso: los endpoints (no los
  // estáticos) requieren una cuenta aprobada
  if (await authGate(req, res)) return;
  const isApi = path.startsWith("/api/") || path.startsWith("/showdown-replays/");

  if (path === "/api/smogon/search-posts") {
    // Sin login (AUTH_DISABLED) cae a la IP del socket, como respaldo
    const key = requestAccount(req)?.id ?? req.socket.remoteAddress ?? "?";
    if (!searchAllowed(key)) {
      res.statusCode = 429;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ error: "Demasiadas búsquedas seguidas: esperá unos minutos" }));
    }
  }

  // Mismo contrato que server.middlewares.use(prefix, handler) de Vite:
  // el handler recibe req.url sin el prefijo
  const mount = (prefix: string, handler: typeof replayProxy) => {
    req.url = url.slice(prefix.length) || "/";
    handler(req as any, res, noNext);
  };
  if (path.startsWith("/showdown-replays/")) return mount("/showdown-replays", replayProxy);
  if (path.startsWith("/api/smogon/")) return mount("/api/smogon", smogonApi);
  if (path.startsWith("/api/db/")) return mount("/api/db", dbApi);
  if (path.startsWith("/api/bank/")) return mount("/api/bank", bankApi.handler);
  if (path === "/api/client-error") return clientErrorApi(req, res);
  if (isApi) {
    res.statusCode = 404;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "Endpoint desconocido" }));
  }

  // Estáticos del build + fallback SPA (los links #/scout/... resuelven a index)
  let file = resolve(join(DIST, path === "/" ? "index.html" : path));
  if (!file.startsWith(DIST + sep) && file !== join(DIST, "index.html")) {
    res.statusCode = 403;
    return res.end();
  }
  try {
    if (!(await stat(file).catch(() => null))?.isFile()) file = join(DIST, "index.html");
    const data = await readFile(file);
    const contentType = MIME[extname(file)] ?? "application/octet-stream";
    res.setHeader("content-type", contentType);
    const compressible = /^(text\/|application\/(json|javascript)|image\/svg\+xml)/.test(contentType);
    if (compressible) res.setHeader("vary", "Accept-Encoding");
    if (file.startsWith(join(DIST, "assets") + sep)) {
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
    } else {
      // El HTML debe revalidarse siempre: si no, tras un deploy el navegador
      // puede seguir corriendo la versión vieja de la lógica de scouting
      res.setHeader("cache-control", "no-cache");
    }
    // A weak validator works for both identity and gzip representations.
    const etag = `W/"${createHash("sha256").update(data).digest("hex")}"`;
    res.setHeader("etag", etag);
    const candidates = req.headers["if-none-match"]?.split(",").map((tag) => tag.trim().replace(/^W\//, "")) ?? [];
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      (candidates.includes("*") || candidates.includes(etag.slice(2)))
    ) {
      res.statusCode = 304;
      return res.end();
    }
    await sendBody(res, data, compressible);
  } catch {
    res.statusCode = 404;
    res.end("404");
  }
});

server.listen(PORT, () => {
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : PORT;
  console.log(`APA Scouter corriendo en http://localhost:${actualPort} (${authSummary(authConfig)})`);
});
