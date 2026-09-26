import type { PokemonSet, ScoutedTeam } from "../types";

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;
}

export interface ScoutRefresh {
  from: string;
  to: string;
  checkedAt: number;
  threads: Array<{ threadId: number; title: string; lastActivity: number; processedBlocks?: string[];
    firstPageKey?: string; lastPageKey?: string; lastPage?: number; fullyCheckedAt?: number }>;
}

/** Fila de la tabla replays tal como viaja por la API */
export interface StoredReplayWire {
  id: string;
  format: string;
  uploadtime: number | null;
  p1Name: string;
  p2Name: string;
  p1Id: string;
  p2Id: string;
  winnerId: string | null;
  data: string;
}

export async function dbApi<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/db${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Error en /api/db${path}`);
  return data as T;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Calcula qué sub-rangos del período pedido faltan scoutear, dada la cobertura
 * guardada. Los últimos `freshDays` días se tratan SIEMPRE como no cubiertos
 * (pueden haber aparecido posts nuevos en threads ya scouteados).
 */
export function computeDateGaps(
  requested: DateRange,
  coverage: DateRange[],
  freshDays = 0
): DateRange[] {
  const freshStart = addDays(today(), -freshDays);
  // La cobertura solo vale hasta el día previo a la ventana fresca
  const usable = coverage
    .map((c) => ({ from: c.from, to: c.to < freshStart ? c.to : addDays(freshStart, -1) }))
    .filter((c) => c.from <= c.to)
    .sort((a, b) => a.from.localeCompare(b.from));

  const gaps: DateRange[] = [];
  let cursor = requested.from;
  for (const c of usable) {
    if (c.to < cursor) continue;
    if (c.from > requested.to) break;
    if (c.from > cursor) {
      gaps.push({ from: cursor, to: addDays(c.from, -1) });
    }
    cursor = addDays(c.to, 1);
    if (cursor > requested.to) break;
  }
  if (cursor <= requested.to) gaps.push({ from: cursor, to: requested.to });
  return gaps;
}

/** Convierte un ScoutedTeam + parse completo en la fila `replays` que guarda el server */
export function toStoredReplay(
  replayId: string,
  format: string,
  uploadtime: number | undefined,
  players: Record<string, string>,
  teams: Record<string, PokemonSet[]>,
  winner: string | undefined,
  toId: (s: string) => string,
  metadata: { replayUrl?: string; leads?: Record<string, string[]> } = {}
): StoredReplayWire {
  return {
    id: replayId,
    format,
    uploadtime: uploadtime ?? null,
    p1Name: players.p1 ?? "?",
    p2Name: players.p2 ?? "?",
    p1Id: toId(players.p1 ?? ""),
    p2Id: toId(players.p2 ?? ""),
    winnerId: winner ? toId(winner) : null,
    data: JSON.stringify({ teams, ...metadata }),
  };
}

/** Reconstruye un ScoutedTeam desde una fila de scout_replays+replays de la DB */
export function storedToScoutedTeam(row: any, format: string): ScoutedTeam | null {
  try {
    const data = JSON.parse(row.data) as { teams: Record<string, PokemonSet[]>; replayUrl?: string; leads?: Record<string, string[]> };
    const playerName = row.player_name as string;
    const isP1 = row.p1_name === playerName;
    return {
      replayId: row.replay_id ?? row.id,
      replayUrl: data.replayUrl ?? `https://replay.pokemonshowdown.com/${row.replay_id ?? row.id}`,
      format,
      playerName,
      opponentName: isP1 ? row.p2_name : row.p1_name,
      uploadTime: row.uploadtime ?? undefined,
      won: row.won === null || row.won === undefined ? undefined : row.won === 1,
      source: row.source,
      tournament: row.tournament ?? undefined,
      team: (isP1 ? data.teams.p1 : data.teams.p2) ?? [],
      leads: data.leads?.[isP1 ? "p1" : "p2"],
    };
  } catch {
    return null;
  }
}
