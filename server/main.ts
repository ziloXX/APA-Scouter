import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, extname, resolve, sep } from "node:path";
import { replayProxy, parseAccounts } from "./replayProxy";
import { createSmogonApi } from "./api";
import { createDbApi } from "./dbApi";
import { sendBody } from "./http";

/**
 * Servidor standalone de APA Scouter para producción.
 * Sirve el build de Vite (dist/) y monta los mismos middlewares que usa el dev
 * server: proxy de replays, API de Smogon (pool de cuentas) y API de la DB.
 *
 * Variables de entorno (.env): SMOGON_ACCOUNTS, APA_ACCESS_KEY (clave de la
 * comunidad; si está vacía no se exige), PORT (default 8080).
 * Correr con: npm run build && npm run build:server && npm start
 */
const PORT = Number(process.env.PORT ?? 8080);
const ACCESS_KEY = process.env.APA_ACCESS_KEY ?? "";
const DIST = resolve("dist");

const smogonApi = createSmogonApi(parseAccounts(process.env));
const dbApi = createDbApi();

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

// Límite por IP para las búsquedas en Smogon (el recurso escaso del pool de
// cuentas): invisible para uso normal, frena bots/abusadores externos.
// Un solo scout de un jugador activo hace 10-15 búsquedas (una por serie de
// torneo + menciones): el tope es anti-abuso, no debe frenar el uso normal.
const SEARCH_LIMIT = Number(process.env.SEARCH_LIMIT ?? 150); // búsquedas por ventana
const SEARCH_WINDOW_MS = 10 * 60 * 1000;
const searchHits = new Map<string, number[]>();
function searchAllowed(ip: string): boolean {
  const now = Date.now();
  const hits = (searchHits.get(ip) ?? []).filter((t) => now - t < SEARCH_WINDOW_MS);
  if (hits.length >= SEARCH_LIMIT) return false;
  hits.push(now);
  searchHits.set(ip, hits);
  if (searchHits.size > 5000) searchHits.clear(); // higiene de memoria
  return true;
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = req.url ?? "/";
  const path = url.split("?")[0];
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "same-origin");

  // Ping siempre abierto (lo usa el pinger que mantiene el server despierto)
  if (path === "/api/ping") {
    res.setHeader("content-type", "application/json");
    return res.end('{"ok":true}');
  }

  // Los endpoints (no los estáticos) requieren la clave de la comunidad, si hay
  const isApi = path.startsWith("/api/") || path.startsWith("/showdown-replays/");
  if (isApi && ACCESS_KEY && req.headers["x-apa-key"] !== ACCESS_KEY) {
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "Clave de acceso inválida" }));
  }

  // Unlike the public health check, this endpoint verifies community access.
  if (path === "/api/access") {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    return res.end('{"ok":true}');
  }

  if (path === "/api/smogon/search-posts") {
    const ip =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ??
      req.socket.remoteAddress ??
      "?";
    if (!searchAllowed(ip)) {
      res.statusCode = 429;
      res.setHeader("content-type", "application/json");
      return res.end(
        JSON.stringify({ error: "Demasiadas búsquedas seguidas: esperá unos minutos" })
      );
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
    if ((req.method === "GET" || req.method === "HEAD") &&
        (candidates.includes("*") || candidates.includes(etag.slice(2)))) {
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
  console.log(
    `APA Scouter corriendo en http://localhost:${actualPort}` +
      (ACCESS_KEY ? " (protegido con clave)" : " (SIN clave de acceso)")
  );
});
