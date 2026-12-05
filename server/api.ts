import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { SmogonClient, UnknownSmogonUserError } from "./smogon";
import { HttpError, json, readJson, positiveInteger } from "./http";
import { ttlCache } from "./ttlCache";
import { log } from "./log";

export interface SmogonAccount {
  user: string;
  pass: string;
}

/**
 * Endpoints del Smogon Scouter, montados en /api/smogon/* dentro del server de Vite.
 * Usa un POOL de cuentas: el anti-flood del buscador es por cuenta, así que cada
 * búsqueda se asigna a la cuenta más libre y varios usuarios scoutean en paralelo.
 * Los threads y posts no tienen anti-flood: se reparten round-robin.
 */
/**
 * Lo leído de Smogon se reutiliza 10 minutos: los scouts seguidos de jugadores
 * del mismo torneo no releen los mismos threads ni repiten búsquedas (cada una
 * cuesta ~11 s de anti-flood). Un post de hace menos de 10 min puede no verse.
 */
const SMOGON_CACHE_MS = 10 * 60 * 1000;

export function createSmogonApi(accounts: SmogonAccount[]): Connect.NextHandleFunction {
  const clients = accounts.filter((a) => a.user && a.pass).map((a) => new SmogonClient(a.user, a.pass));
  let rr = 0;
  // Cada entrada guarda tandas de ~12 páginas: 120 entradas cubren varias series sin disparar memoria
  const threadCache = ttlCache<unknown>(SMOGON_CACHE_MS, 120);
  const smallCache = ttlCache<unknown>(SMOGON_CACHE_MS, 500);

  const pickForSearch = () => clients.reduce((best, c) => (c.availableAt < best.availableAt ? c : best));
  const pickAny = () => clients[rr++ % clients.length];

  return async (req, res: ServerResponse) => {
    try {
      const body = await readJson(req, 64 * 1024);
      if (body.threadId !== undefined) positiveInteger(body.threadId, "threadId");
      if (body.fromPage !== undefined) positiveInteger(body.fromPage, "fromPage", 10000);
      if (body.maxPages !== undefined) positiveInteger(body.maxPages, "maxPages", 60);
      for (const field of ["keywords", "users", "newerThan", "olderThan"]) {
        if (body[field] !== undefined && (typeof body[field] !== "string" || body[field].length > 500)) {
          throw new HttpError(400, `${field} inválido`);
        }
      }
      if (clients.length === 0) {
        return json(res, 500, {
          error: "No hay cuentas de Smogon configuradas: revisá SMOGON_ACCOUNTS en .env",
        });
      }
      // req.url ya viene sin el prefijo /api/smogon
      switch (req.url?.split("?")[0]) {
        case "/search-posts": {
          const opts = {
            keywords: body.keywords,
            users: body.users,
            threadId: body.threadId,
            newerThan: body.newerThan,
            olderThan: body.olderThan,
            titleOnly: body.titleOnly === true,
            maxPages: body.maxPages,
          };
          try {
            const hits = await smallCache(`search:${JSON.stringify(opts)}`, () => pickForSearch().searchPosts(opts));
            return json(res, 200, { hits });
          } catch (e) {
            // Nombre mal escrito o inexistente: no hay posts, pero no es una falla del scouter
            if (e instanceof UnknownSmogonUserError) return json(res, 200, { hits: [], unknownUser: e.username });
            throw e;
          }
        }
        case "/post": {
          if (typeof body.url !== "string" || !body.url.startsWith("https://www.smogon.com/forums/")) {
            return json(res, 400, { error: "URL inválida" });
          }
          return json(res, 200, await smallCache(`post:${body.url}`, () => pickAny().fetchPost(body.url)));
        }
        case "/thread": {
          if (!body.threadId) return json(res, 400, { error: "threadId requerido" });
          const { threadId, maxPages, fromPage } = body;
          return json(
            res,
            200,
            await threadCache(`thread:${threadId}:${fromPage ?? 1}:${maxPages ?? 60}`, () =>
              pickAny().fetchThread(Number(threadId), maxPages, fromPage),
            ),
          );
        }
        default:
          return json(res, 404, { error: "Endpoint desconocido" });
      }
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 405) res.setHeader("allow", "POST");
        return json(res, e.status, { error: e.message });
      }
      // El detalle queda en los logs del servidor; al público solo un genérico
      log("error", "smogon-api", { path: req.url, error: e });
      return json(res, 500, {
        error: "El scouter tuvo un problema al procesar la búsqueda. Probá de nuevo en unos minutos.",
      });
    }
  };
}
