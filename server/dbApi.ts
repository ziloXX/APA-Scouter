import type { Connect } from "vite";
import type { ServerResponse } from "node:http";
import { openDb, type ScouterDb } from "./db";
import { HttpError, json, readJson } from "./http";
import { validateDbBody } from "./dbValidation";
import { requestAccount } from "./auth";
import { log } from "./log";
import { createSuperbank, type Superbank } from "./superbank";
import { toId } from "../src/lib/normalize";
import { otherSlot, sidesFromRow, type ReplaySides, type Slot } from "../src/lib/teams";

/** Completa al vuelo equipo y leads del rival en scouts compartidos previos. */
async function hydrateSharedResults(db: ScouterDb, results: unknown[]): Promise<unknown[]> {
  if (!Array.isArray(results) || results.length === 0) return results;
  const needsTeam = (item: any) => !Array.isArray(item?.opponentTeam) || item.opponentTeam.length === 0;
  const needsLeads = (item: any) => !Array.isArray(item?.opponentLeads) || item.opponentLeads.length === 0;
  const missingIds = [
    ...new Set(
      results
        .filter((item): item is Record<string, any> => Boolean(item && typeof item === "object"))
        .filter((item) => typeof item.replayId === "string" && item.replayId && (needsTeam(item) || needsLeads(item)))
        .map((item) => item.replayId as string),
    ),
  ];
  if (missingIds.length === 0) return results;

  try {
    const rows = await db.getReplaysByIds(missingIds);
    const byId = new Map<string, ReplaySides>();
    for (const r of rows) {
      const sides = sidesFromRow(r);
      if (sides) byId.set(sides.replayId, sides);
    }
    if (byId.size === 0) return results;

    return results.map((item: any) => {
      if (!item || typeof item !== "object" || typeof item.replayId !== "string") return item;
      const wantTeam = needsTeam(item);
      const wantLeads = needsLeads(item);
      if (!wantTeam && !wantLeads) return item;
      const sides = byId.get(item.replayId);
      if (!sides) return item;

      const p1Id = toId(sides.players.p1 ?? "");
      const p2Id = toId(sides.players.p2 ?? "");
      const playerId = toId(item.playerName ?? "");
      const oppId = toId(item.opponentName ?? "");
      let slot: Slot | null = null;
      if (playerId && playerId === p1Id && playerId !== p2Id) slot = "p1";
      else if (playerId && playerId === p2Id && playerId !== p1Id) slot = "p2";
      else if (oppId && oppId === p2Id && oppId !== p1Id) slot = "p1";
      else if (oppId && oppId === p1Id && oppId !== p2Id) slot = "p2";
      else if (playerId && playerId === p1Id) slot = "p1";
      else if (playerId && playerId === p2Id) slot = "p2";
      if (!slot) return item;

      const opp = otherSlot(slot);
      const opponentTeam = wantTeam && sides.teams[opp]?.length ? sides.teams[opp] : undefined;
      const opponentLeads = wantLeads && sides.leads?.[opp]?.length ? sides.leads[opp] : undefined;
      if (!opponentTeam && !opponentLeads) return item;
      return {
        ...item,
        ...(opponentTeam ? { opponentTeam } : {}),
        ...(opponentLeads ? { opponentLeads } : {}),
      };
    });
  } catch {
    return results;
  }
}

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
 * onReplaysSaved avisa qué tier cambió (sin tier: todas) para rearmar el banco de APACalc.
 */
export function createDbApi(
  connect: () => Promise<ScouterDb> = openDb,
  onReplaysSaved: (format?: string) => void = () => {},
  superbank?: Superbank,
): Connect.NextHandleFunction {
  const getDb = lazyDb(connect);
  const bank = superbank ?? createSuperbank(getDb);
  const savedFormats = (format: string, replays: Array<{ format: string }> = []) =>
    new Set([format, ...replays.map((r) => r.format)]).forEach((f) => onReplaysSaved(f));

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
        const results = await hydrateSharedResults(db, JSON.parse(row.results));
        return json(res, 200, {
          canonicalToken: row.token,
          kind: row.kind,
          summary,
          results,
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
          ]);
          return json(res, 200, { alts, coverage, scoutReplays, refresh });
        }
        case "/smogon-save": {
          if (body.identityPolicy === "pairing-v3")
            await d.invalidateLegacyScout(body.smogonId, body.replaceDerived === true);
          await d.upsertReplays(body.replays ?? []);
          await d.addScoutReplays(body.scoutReplays ?? []);
          await d.addAlts(body.alts ?? []);
          if (body.coverage) await d.addSmogonCoverage(body.smogonId, body.format, body.coverage);
          if (body.coverage && body.refresh) await d.saveScoutRefresh(body.smogonId, body.format, body.refresh);
          savedFormats(body.format, body.replays);
          return json(res, 200, { ok: true });
        }
        case "/livetour-coverage": {
          return json(res, 200, { coverage: await d.getLivetourCoverage(body.format) });
        }
        case "/livetour-save": {
          await d.upsertReplays(body.replays ?? []);
          if (body.coverage) await d.addLivetourCoverage(body.format, body.coverage);
          savedFormats(body.format, body.replays);
          return json(res, 200, { ok: true });
        }
        case "/forget": {
          // Destructivo y sin uso en la interfaz: solo admins (o el server sin login, AUTH_DISABLED)
          const account = requestAccount(req);
          if (account && !account.isAdmin) return json(res, 403, { error: "Solo para admins" });
          if (!body.smogonId) return json(res, 400, { error: "smogonId requerido" });
          await d.forgetUser(String(body.smogonId));
          onReplaysSaved(); // cambian los torneos de las replays de todas sus tiers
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
        case "/complete-teams": {
          return json(res, 200, await bank.completeTeams(toId(body.format), body.teams));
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
