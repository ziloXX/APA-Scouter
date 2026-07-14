import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { SmogonClient } from "./smogon";

export interface SmogonAccount {
  user: string;
  pass: string;
}

function readBody(req: Connect.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

/**
 * Endpoints del Smogon Scouter, montados en /api/smogon/* dentro del server de Vite.
 * Usa un POOL de cuentas: el anti-flood del buscador es por cuenta, así que cada
 * búsqueda se asigna a la cuenta más libre y varios usuarios scoutean en paralelo.
 * Los threads y posts no tienen anti-flood: se reparten round-robin.
 */
export function createSmogonApi(accounts: SmogonAccount[]): Connect.NextHandleFunction {
  const clients = accounts
    .filter((a) => a.user && a.pass)
    .map((a) => new SmogonClient(a.user, a.pass));
  let rr = 0;

  const pickForSearch = () =>
    clients.reduce((best, c) => (c.availableAt < best.availableAt ? c : best));
  const pickAny = () => clients[rr++ % clients.length];

  return async (req, res: ServerResponse) => {
    try {
      if (clients.length === 0) {
        return json(res, 500, {
          error: "No hay cuentas de Smogon configuradas: revisá SMOGON_ACCOUNTS en .env",
        });
      }
      const body = await readBody(req);
      // req.url ya viene sin el prefijo /api/smogon
      switch (req.url?.split("?")[0]) {
        case "/search-posts": {
          const hits = await pickForSearch().searchPosts({
            keywords: body.keywords,
            users: body.users,
            threadId: body.threadId,
            newerThan: body.newerThan,
            olderThan: body.olderThan,
            titleOnly: body.titleOnly,
            maxPages: body.maxPages,
          });
          return json(res, 200, { hits });
        }
        case "/post": {
          if (!body.url?.startsWith("https://www.smogon.com/")) {
            return json(res, 400, { error: "URL inválida" });
          }
          return json(res, 200, await pickAny().fetchPost(body.url));
        }
        case "/thread": {
          if (!body.threadId) return json(res, 400, { error: "threadId requerido" });
          return json(
            res,
            200,
            await pickAny().fetchThread(Number(body.threadId), body.maxPages, body.fromPage)
          );
        }
        default:
          return json(res, 404, { error: "Endpoint desconocido" });
      }
    } catch (e) {
      // El detalle queda en los logs del servidor; al público solo un genérico
      console.error("[api/smogon]", req.url, e);
      return json(res, 500, {
        error: "El scouter tuvo un problema al procesar la búsqueda. Probá de nuevo en unos minutos.",
      });
    }
  };
}
