import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { replayProxy, parseAccounts } from "./replayProxy";
import { createSmogonApi } from "./api";
import { createDbApi } from "./dbApi";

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

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const url = req.url ?? "/";
  const path = url.split("?")[0];

  // Los endpoints (no los estáticos) requieren la clave de la comunidad
  const isApi = path.startsWith("/api/") || path.startsWith("/showdown-replays/");
  if (isApi && ACCESS_KEY && req.headers["x-apa-key"] !== ACCESS_KEY) {
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "Clave de acceso inválida" }));
  }

  if (path === "/api/ping") {
    res.setHeader("content-type", "application/json");
    return res.end('{"ok":true}');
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

  // Estáticos del build + fallback SPA (los links #/scout/... resuelven a index)
  let file = resolve(join(DIST, path === "/" ? "index.html" : path));
  if (!file.startsWith(DIST + sep) && file !== join(DIST, "index.html")) {
    res.statusCode = 403;
    return res.end();
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
  try {
    const data = readFileSync(file);
    res.setHeader("content-type", MIME[extname(file)] ?? "application/octet-stream");
    if (path.startsWith("/assets/")) {
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
    }
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end("404");
  }
});

server.listen(PORT, () => {
  console.log(
    `APA Scouter corriendo en http://localhost:${PORT}` +
      (ACCESS_KEY ? " (protegido con clave)" : " (SIN clave de acceso)")
  );
});
