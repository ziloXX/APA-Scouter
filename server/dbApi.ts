import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { openDb, type ScouterDb } from "./db";
import { HttpError, json, readJson } from "./http";
import { validateDbBody } from "./dbValidation";
import { requestAccount } from "./auth";
import { log } from "./log";
import { toId } from "../src/lib/normalize";

/** Una conexión compartida por proceso, abierta al primer uso. */
export function lazyDb(connect: () => Promise<ScouterDb> = openDb): () => Promise<ScouterDb> {
  let dbPromise: Promise<ScouterDb> | null = null;
  return () =>
    (dbPromise ??= connect().catch((error) => {
      dbPromise = null; // Una caída pasajera de la base no debe dejar inutilizado el proceso.
      throw error;
    }));
}

/**
 * Endpoints de la base de datos del scouter, montados en /api/db/*.
 * SQLite corre en el server: el navegador solo intercambia JSON.
 */
export function createDbApi(connect: () => Promise<ScouterDb> = openDb): Connect.NextHandleFunction {
  const getDb = lazyDb(connect);

  return async (req, res: ServerResponse) => {
    try {
      const path = req.url?.split("?")[0] ?? "";

      // GET /shared/<token>
      if (req.method === "GET" && path.startsWith("/shared/")) {
        const token = path.slice("/shared/".length);
        const db = await getDb();
        const row: any = await db.getSharedScout(token);
        if (!row) {
          const canonicalToken = await db.resolveSharedScoutToken(token);
          return json(
            res,
            404,
            canonicalToken
              ? { error: "Este scout fue vaciado y espera una nueva búsqueda.", canonicalToken, pending: true }
              : { error: "Scout compartido no encontrado" },
          );
        }
        const summary = JSON.parse(row.summary);
        // Abrir el link cuenta como uso del scout (no se purga mientras se consulte)
        if (row.kind === "smogon") {
          const value = (label: string) => summary.find?.((entry: any) => entry.label === label)?.value;
          const [user, tier] = [toId(value("Rival (Smogon)") ?? ""), toId(value("Tier") ?? "")];
          if (user && tier) await db.touchScout(user, tier);
        }
        return json(res, 200, {
          canonicalToken: row.token,
          kind: row.kind,
          summary,
          results: JSON.parse(row.results),
          createdAt: row.created_at,
        });
      }

      const body = await readJson(req);
      validateDbBody(path, body);
      const d = await getDb();
      switch (path) {
        case "/replays-by-player": {
          return json(res, 200, {
            replays: await d.getReplaysByPlayer(body.format, body.playerId, {
              excludeIds: body.excludeIds,
              from: body.from,
              to: body.to,
            }),
          });
        }
        case "/replays-by-ids": {
          return json(res, 200, { replays: await d.getReplaysByIds(body.ids ?? [], body.playerIds) });
        }
        case "/scout-cache": {
          // Todo lo que el Smogon Scouter necesita para arrancar, en una sola llamada
          const [alts, coverage, scoutReplays, refresh] = await Promise.all([
            d.getAlts(body.smogonId),
            d.getSmogonCoverage(body.smogonId, body.format),
            d.getScoutReplays(body.smogonId, body.format),
            d.getScoutRefresh(body.smogonId, body.format),
            d.touchScout(body.smogonId, body.format),
          ]);
          return json(res, 200, { alts, coverage, scoutReplays, refresh });
        }
        case "/smogon-save": {
          await d.touchScout(body.smogonId, body.format);
          if (body.identityPolicy === "pairing-v3")
            await d.invalidateLegacyScout(body.smogonId, body.replaceDerived === true);
          await d.upsertReplays(body.replays ?? []);
          await d.addScoutReplays(body.scoutReplays ?? []);
          await d.addAlts(body.alts ?? []);
          if (body.coverage) await d.addSmogonCoverage(body.smogonId, body.format, body.coverage);
          if (body.coverage && body.refresh) await d.saveScoutRefresh(body.smogonId, body.format, body.refresh);
          return json(res, 200, { ok: true });
        }
        case "/livetour-coverage": {
          return json(res, 200, { coverage: await d.getLivetourCoverage(body.format) });
        }
        case "/livetour-save": {
          await d.upsertReplays(body.replays ?? []);
          if (body.coverage) await d.addLivetourCoverage(body.format, body.coverage);
          return json(res, 200, { ok: true });
        }
        case "/forget": {
          // Destructivo y sin uso en la interfaz: solo admins (o el server sin login, AUTH_DISABLED)
          const account = requestAccount(req);
          if (account && !account.isAdmin) return json(res, 403, { error: "Solo para admins" });
          if (!body.smogonId) return json(res, 400, { error: "smogonId requerido" });
          await d.forgetUser(String(body.smogonId));
          return json(res, 200, { ok: true });
        }
        case "/shared": {
          const token = await d.saveSharedScout(
            body.kind ?? "smogon",
            JSON.stringify(body.summary ?? []),
            JSON.stringify(body.results ?? []),
            body.smogonId,
            body.format,
            body.preserveExisting === true,
            requestAccount(req)?.id ?? null,
          );
          return json(res, 200, { token });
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
      log("error", "db-api", { path: req.url, error: e });
      return json(res, 500, {
        error: "El scouter tuvo un problema al guardar o leer datos. Probá de nuevo en unos minutos.",
      });
    }
  };
}
