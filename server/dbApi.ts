import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { openDb, type ScouterDb } from "./db";
import { HttpError, json, readJson } from "./http";
import { validateDbBody } from "./dbValidation";

/**
 * Endpoints de la base de datos del scouter, montados en /api/db/*.
 * SQLite corre en el server: el navegador solo intercambia JSON.
 */
export function createDbApi(connect: () => Promise<ScouterDb> = openDb): Connect.NextHandleFunction {
  let dbPromise: Promise<ScouterDb> | null = null;
  const getDb = () => (dbPromise ??= connect().catch((error) => {
    dbPromise = null; // A transient database outage must not poison this process forever.
    throw error;
  }));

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
          return json(res, 404, canonicalToken
            ? { error: "Este scout fue vaciado y espera una nueva búsqueda.", canonicalToken, pending: true }
            : { error: "Scout compartido no encontrado" });
        }
        return json(res, 200, {
          canonicalToken: row.token,
          kind: row.kind,
          summary: JSON.parse(row.summary),
          results: JSON.parse(row.results),
          createdAt: row.created_at,
        });
      }

      const body = await readJson(req);
      validateDbBody(path, body);
      const d = await getDb();
      switch (path) {
        case "/replays": {
          await d.upsertReplays(body.replays ?? []);
          return json(res, 200, { ok: true });
        }
        case "/replays-by-player": {
          return json(res, 200, {
            replays: await d.getReplaysByPlayer(body.format, body.playerId),
          });
        }
        case "/replays-by-ids": {
          return json(res, 200, { replays: await d.getReplaysByIds(body.ids ?? []) });
        }
        case "/alts/get": {
          return json(res, 200, { alts: await d.getAlts(body.smogonId) });
        }
        case "/alts/add": {
          await d.addAlts(body.alts ?? []);
          return json(res, 200, { ok: true });
        }
        case "/scout-cache": {
          // Todo lo que el Smogon Scouter necesita para arrancar, en una sola llamada
          const [alts, coverage, scoutReplays, refresh] = await Promise.all([
            d.getAlts(body.smogonId),
            d.getSmogonCoverage(body.smogonId, body.format),
            d.getScoutReplays(body.smogonId, body.format),
            d.getScoutRefresh(body.smogonId, body.format),
          ]);
          return json(res, 200, { alts, coverage, scoutReplays, refresh });
        }
        case "/smogon-save": {
          if (body.identityPolicy === "pairing-v3") await d.invalidateLegacyScout(body.smogonId, body.replaceDerived === true);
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
        case "/thread-posts/get": {
          if (!body.threadId) return json(res, 400, { error: "threadId requerido" });
          return json(res, 200, await d.getThreadPosts(Number(body.threadId)));
        }
        case "/thread-posts/add": {
          if (!body.threadId) return json(res, 400, { error: "threadId requerido" });
          await d.addThreadPosts(Number(body.threadId), body.posts ?? []);
          return json(res, 200, { ok: true });
        }
        case "/forget": {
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
            body.preserveExisting === true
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
      console.error("[api/db]", req.url, e);
      return json(res, 500, {
        error: "El scouter tuvo un problema al guardar o leer datos. Probá de nuevo en unos minutos.",
      });
    }
  };
}
