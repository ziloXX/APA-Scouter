import { HttpError, positiveInteger, requireText } from "./http";
import { replayLink } from "../src/lib/replayUrl";
import { toId } from "../src/lib/normalize";

const bad = (field: string): never => {
  throw new HttpError(400, `${field} inválido`);
};
function record(value: unknown): asserts value is Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad("Objeto");
}
function rows(body: Record<string, any>, key: string, check: (row: any) => void) {
  if (body[key] === undefined) return;
  if (!Array.isArray(body[key]) || body[key].length > 10000) bad(key);
  for (const row of body[key]) check(row);
}
function textFields(row: Record<string, any>, keys: string[]) {
  for (const key of keys) requireText(row[key], key);
}
function date(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) bad("Fecha");
  const parsed = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) bad("Fecha");
}
function pokemonTeam(value: unknown) {
  if (!Array.isArray(value) || value.length > 24) bad("Equipo");
  for (const mon of value as unknown[]) {
    record(mon);
    requireText(mon.species, "species");
    if (!Array.isArray(mon.moves) || mon.moves.length > 24) bad("moves");
    mon.moves.forEach((m: unknown) => requireText(m, "move"));
    for (const key of ["item", "ability", "teraType"]) {
      if (mon[key] !== undefined) requireText(mon[key], key);
    }
  }
}
function leads(value: unknown) {
  if (!Array.isArray(value) || value.length > 3) bad("leads");
  (value as unknown[]).forEach((name) => requireText(name, "lead"));
}
function replayUrl(value: unknown) {
  if (typeof value !== "string" || replayLink(value)?.url !== value) bad("replayUrl");
}
function replay(row: unknown) {
  record(row);
  textFields(row, ["id", "format", "p1Name", "p2Name"]);
  for (const key of ["p1Id", "p2Id"]) {
    if (typeof row[key] !== "string" || row[key].length > 256) bad(key);
  }
  if (row.uploadtime !== null && (typeof row.uploadtime !== "number" || !Number.isFinite(row.uploadtime)))
    bad("uploadtime");
  if (row.winnerId !== null) requireText(row.winnerId, "winnerId");
  requireText(row.data, "data", 128 * 1024);
  let data;
  try {
    data = JSON.parse(row.data);
  } catch {
    bad("data");
  }
  record(data);
  record(data.teams);
  pokemonTeam(data.teams.p1);
  pokemonTeam(data.teams.p2);
  if (data.replayUrl !== undefined) replayUrl(data.replayUrl);
  if (data.leads !== undefined) {
    record(data.leads);
    leads(data.leads.p1);
    leads(data.leads.p2);
  }
}

/** Valida todo el pedido antes de escribir; no garantiza de dónde salieron los datos. */
export function validateDbBody(path: string, body: Record<string, any>) {
  const fields: Record<string, string[]> = {
    "/replays-by-player": ["format", "playerId"],
    "/replays-by-ids": [],
    "/scout-cache": ["smogonId", "format"],
    "/smogon-save": ["smogonId", "format"],
    "/livetour-coverage": ["format"],
    "/livetour-save": ["format"],
    "/forget": ["smogonId"],
    "/shared": [],
    "/complete-teams": ["format"],
  };
  if (!Object.hasOwn(fields, path)) throw new HttpError(404, "Endpoint desconocido");
  textFields(body, fields[path]);
  rows(body, "ids", (id) => requireText(id, "id"));
  rows(body, "playerIds", (id) => requireText(id, "playerId"));
  rows(body, "excludeIds", (id) => requireText(id, "excludeId"));
  if (path === "/replays-by-player") {
    for (const key of ["from", "to"]) {
      if (body[key] !== undefined && (typeof body[key] !== "number" || !Number.isFinite(body[key]))) bad(key);
    }
    if (body.from !== undefined && body.to !== undefined && body.from > body.to) bad("Rango");
  }
  rows(body, "replays", replay);
  rows(body, "alts", (row) => {
    record(row);
    textFields(row, ["smogonId", "altId", "altName", "source"]);
  });
  rows(body, "scoutReplays", (row) => {
    record(row);
    textFields(row, ["smogonId", "format", "replayId", "source", "playerName"]);
    if (row.tournament !== null) requireText(row.tournament, "tournament", 1000);
    if (row.won !== null && row.won !== 0 && row.won !== 1) bad("won");
  });
  if (body.coverage != null) {
    record(body.coverage);
    if (path === "/smogon-save") {
      date(body.coverage.from);
      date(body.coverage.to);
      if (body.coverage.from > body.coverage.to) bad("coverage");
    } else if (path === "/livetour-save") {
      positiveInteger(body.coverage.start, "start");
      positiveInteger(body.coverage.end, "end");
      if (body.coverage.start > body.coverage.end) bad("coverage");
    }
  }
  if (path === "/smogon-save" && body.refresh != null) {
    record(body.refresh);
    date(body.refresh.from);
    date(body.refresh.to);
    if (
      !body.coverage ||
      body.refresh.from !== body.coverage.from ||
      body.refresh.to !== body.coverage.to ||
      !Number.isSafeInteger(body.refresh.checkedAt) ||
      body.refresh.checkedAt <= 0 ||
      body.refresh.checkedAt > Date.now() + 60000 ||
      !Array.isArray(body.refresh.threads) ||
      (body.refresh.publicPaged !== undefined && body.refresh.publicPaged !== true)
    )
      bad("refresh");
    rows(body.refresh, "threads", (row) => {
      record(row);
      positiveInteger(row.threadId, "threadId");
      requireText(row.title, "title", 1000);
      if (!Number.isSafeInteger(row.lastActivity) || row.lastActivity <= 0 || row.lastActivity > Date.now() + 60000)
        bad("lastActivity");
      if (row.processedBlocks !== undefined) {
        if (
          !Array.isArray(row.processedBlocks) ||
          row.processedBlocks.length > 10000 ||
          row.processedBlocks.some((key: unknown) => typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key))
        )
          bad("processedBlocks");
      }
      for (const key of ["firstPageKey", "lastPageKey"])
        if (row[key] !== undefined && (typeof row[key] !== "string" || !/^[a-f0-9]{64}$/.test(row[key]))) bad(key);
      if (row.lastPage !== undefined) positiveInteger(row.lastPage, "lastPage");
      if (
        row.fullyCheckedAt !== undefined &&
        (!Number.isSafeInteger(row.fullyCheckedAt) ||
          row.fullyCheckedAt <= 0 ||
          row.fullyCheckedAt > Date.now() + 60000)
      )
        bad("fullyCheckedAt");
    });
  }
  if (path === "/shared") {
    if (body.preserveExisting !== undefined && typeof body.preserveExisting !== "boolean") bad("preserveExisting");
    if (!["scout", "smogon", "livetour"].includes(body.kind)) bad("kind");
    if (!Array.isArray(body.summary) || !Array.isArray(body.results)) bad("Scout compartido");
    rows(body, "summary", (row) => {
      record(row);
      textFields(row, ["label"]);
      if (typeof row.value !== "string") bad("value");
    });
    rows(body, "results", (row) => {
      record(row);
      textFields(row, ["replayId", "format", "playerName", "opponentName"]);
      replayUrl(row.replayUrl);
      if (row.leads !== undefined) leads(row.leads);
      pokemonTeam(row.team);
      if (row.opponentTeam !== undefined) pokemonTeam(row.opponentTeam);
      if (row.opponentLeads !== undefined) leads(row.opponentLeads);
      if (row.won !== undefined && typeof row.won !== "boolean") bad("won");
      if (row.uploadTime !== undefined && (typeof row.uploadTime !== "number" || !Number.isFinite(row.uploadTime)))
        bad("uploadTime");
      if (row.tournament !== undefined) requireText(row.tournament, "tournament", 1000);
    });
    if (body.kind === "smogon") {
      requireText(body.smogonId, "smogonId", 256);
      requireText(body.format, "format", 128);
      const user = toId(body.smogonId);
      const tier = toId(body.format);
      const summaryUser = body.summary.find((row: any) => row.label === "Rival (Smogon)")?.value;
      const summaryTier = body.summary.find((row: any) => row.label === "Tier")?.value;
      if (
        !user ||
        !tier ||
        toId(summaryUser ?? "") !== user ||
        toId(summaryTier ?? "") !== tier ||
        body.results.some((row: any) => toId(row.format) !== tier)
      )
        bad("Identidad del scout");
    }
  }
  if (path === "/complete-teams") {
    if (!/^[a-z0-9]{2,64}$/.test(toId(body.format))) bad("format");
    if (!Array.isArray(body.teams) || body.teams.length > 1000) bad("teams");
    for (const row of body.teams) {
      record(row);
      textFields(row, ["key", "replayId", "playerName"]);
      pokemonTeam(row.team);
    }
  }
}
