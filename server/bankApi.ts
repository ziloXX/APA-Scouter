import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import type { ScouterDb } from "./db";
import { json, sendBody } from "./http";
import { log } from "./log";
import { toId } from "../src/lib/normalize";
import { defaultReplayUrl } from "../src/lib/teams";
import type { PokemonSet } from "../src/types";

/** Un lado de una replay del banco: lo que se vio de cada Pokémon. */
export type BankMon = Pick<PokemonSet, "species" | "item" | "ability" | "teraType" | "moves">;

/** Replay del banco tal como la recibe APACalc. Los lados van en orden p1, p2. */
export interface BankReplay {
  id: string;
  url: string;
  uploadtime: number | null;
  tournament: string | null;
  players: [string, string];
  /** 0 = ganó p1, 1 = ganó p2, null = sin ganador conocido */
  winner: 0 | 1 | null;
  teams: [BankMon[], BankMon[]];
}

interface BuiltBank {
  etag: string;
  body: string;
}

/** Tiers que se mantienen armadas en memoria a la vez (cada una puede pesar algunos MB). */
const MAX_FORMATS = 16;

function bankTeam(value: unknown): BankMon[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((mon) => mon && typeof mon.species === "string" && mon.species)
    .map((mon) => ({
      species: mon.species,
      ...(typeof mon.item === "string" ? { item: mon.item } : {}),
      ...(typeof mon.ability === "string" ? { ability: mon.ability } : {}),
      ...(typeof mon.teraType === "string" ? { teraType: mon.teraType } : {}),
      moves: Array.isArray(mon.moves) ? mon.moves.filter((m: unknown) => typeof m === "string") : [],
    }));
}

function winnerSide(row: Record<string, unknown>): 0 | 1 | null {
  if (row.winner_id == null) return null;
  const winner = String(row.winner_id);
  if (winner === String(row.p1_id)) return 0;
  if (winner === String(row.p2_id)) return 1;
  return null;
}

/** Arma el banco de una tier con las filas de la base; las replays corruptas o vacías se saltean. */
export function buildBank(
  format: string,
  rows: { replays: Record<string, unknown>[]; tournaments: Record<string, unknown>[] },
): BuiltBank {
  const tournaments = new Map<string, string>();
  for (const row of rows.tournaments) {
    const id = String(row.replay_id);
    if (!tournaments.has(id)) tournaments.set(id, String(row.tournament));
  }
  const replays: BankReplay[] = [];
  for (const row of rows.replays) {
    let data: any;
    try {
      data = JSON.parse(String(row.data));
    } catch {
      continue;
    }
    const teams: [BankMon[], BankMon[]] = [bankTeam(data?.teams?.p1), bankTeam(data?.teams?.p2)];
    if (!teams[0].length && !teams[1].length) continue;
    const id = String(row.id);
    replays.push({
      id,
      url: typeof data.replayUrl === "string" ? data.replayUrl : defaultReplayUrl(id),
      uploadtime: row.uploadtime == null ? null : Number(row.uploadtime),
      tournament: tournaments.get(id) ?? null,
      players: [String(row.p1_name), String(row.p2_name)],
      winner: winnerSide(row),
      teams,
    });
  }
  replays.sort((a, b) => (b.uploadtime ?? 0) - (a.uploadtime ?? 0) || a.id.localeCompare(b.id));
  const body = JSON.stringify({ format, count: replays.length, replays });
  return { etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 40)}"`, body };
}

/**
 * Banco de equipos para APACalc, en GET /api/bank/<tier>: todas las replays
 * guardadas de esa tier, con los dos equipos. La extensión lo revisa en cada
 * partida con If-None-Match, así que cada tier queda armada en memoria y solo
 * se vuelve a leer de la base después de que un scout guarda replays nuevas.
 */
export function createBankApi(getDb: () => Promise<ScouterDb>) {
  const built = new Map<string, Promise<BuiltBank>>();

  function load(format: string): Promise<BuiltBank> {
    const cached = built.get(format);
    if (cached) {
      // Uso reciente al final: al pasarse de MAX_FORMATS se descarta la menos pedida
      built.delete(format);
      built.set(format, cached);
      return cached;
    }
    const pending = (async () => buildBank(format, await (await getDb()).getBankRows(format)))();
    built.set(format, pending);
    // Una caída de la base no deja la falla guardada: el próximo pedido reintenta
    pending.catch(() => {
      if (built.get(format) === pending) built.delete(format);
    });
    while (built.size > MAX_FORMATS) built.delete(built.keys().next().value!);
    return pending;
  }

  /** Un scout guardó replays: esa tier (o todas, sin tier) se rearma en el próximo pedido. */
  function invalidate(format?: string) {
    if (format === undefined) built.clear();
    else built.delete(toId(format));
  }

  async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.setHeader("allow", "GET, HEAD");
        return json(res, 405, { error: "Usá GET para el banco" });
      }
      // req.url ya viene sin el prefijo /api/bank
      const format = (req.url ?? "").split("?")[0].replace(/^\/+|\/+$/g, "");
      if (!/^[a-z0-9]{2,64}$/.test(format)) return json(res, 400, { error: "Tier inválida" });
      const bank = await load(format);
      res.setHeader("etag", bank.etag);
      res.setHeader("cache-control", "private, no-cache");
      res.setHeader("vary", "Accept-Encoding");
      const candidates = req.headers["if-none-match"]?.split(",").map((tag) => tag.trim().replace(/^W\//, "")) ?? [];
      if (candidates.includes(bank.etag) || candidates.includes("*")) {
        res.statusCode = 304;
        return res.end();
      }
      res.setHeader("content-type", "application/json; charset=utf-8");
      return sendBody(res, bank.body);
    } catch (e) {
      log("error", "bank-api", { path: req.url, error: e });
      return json(res, 500, { error: "El scouter no pudo armar el banco de equipos. Probá de nuevo en unos minutos." });
    }
  }

  return { handler, invalidate };
}

export type BankApi = ReturnType<typeof createBankApi>;
