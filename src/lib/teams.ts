import { toId } from "./normalize";
import type { PokemonSet, ScoutedTeam } from "../types";

export type Slot = "p1" | "p2";
export const SLOTS: readonly Slot[] = ["p1", "p2"];
export const otherSlot = (slot: Slot): Slot => (slot === "p1" ? "p2" : "p1");
export const defaultReplayUrl = (replayId: string) => `https://replay.pokemonshowdown.com/${replayId}`;

/** Una replay vista desde ambos lados: lo que comparten un log recién parseado y una fila de la DB. */
export interface ReplaySides {
  replayId: string;
  replayUrl?: string;
  uploadTime?: number;
  players: Partial<Record<Slot, string>>;
  teams: Partial<Record<Slot, PokemonSet[]>>;
  leads?: Partial<Record<Slot, string[]>>;
  /** Nombre o id del ganador (se compara normalizado); undefined si no hubo */
  winner?: string;
}

/** El equipo de un lado de la replay como resultado de scout. */
export function teamFromSide(
  sides: ReplaySides,
  slot: Slot,
  format: string,
  extra: { won?: boolean; source?: ScoutedTeam["source"]; tournament?: string; playerName?: string } = {},
): ScoutedTeam {
  const opp = otherSlot(slot);
  const playerName = extra.playerName ?? sides.players[slot] ?? "?";
  const opponentTeam = sides.teams[opp];
  const opponentLeads = sides.leads?.[opp];
  const won =
    "won" in extra ? extra.won : sides.winner === undefined ? undefined : toId(sides.winner) === toId(playerName);
  return {
    replayId: sides.replayId,
    replayUrl: sides.replayUrl ?? defaultReplayUrl(sides.replayId),
    format,
    playerName,
    opponentName: sides.players[opp] ?? "?",
    uploadTime: sides.uploadTime,
    won,
    team: sides.teams[slot] ?? [],
    leads: sides.leads?.[slot],
    ...(opponentTeam?.length ? { opponentTeam } : {}),
    ...(opponentLeads?.length ? { opponentLeads } : {}),
    ...(extra.source ? { source: extra.source } : {}),
    ...(extra.tournament !== undefined ? { tournament: extra.tournament } : {}),
  };
}

/** Fila de `replays` (o del join con `scout_replays`) a ReplaySides; null si su JSON está corrupto. */
export function sidesFromRow(row: Record<string, any>): ReplaySides | null {
  try {
    const data = JSON.parse(row.data) as {
      teams: Record<Slot, PokemonSet[]>;
      replayUrl?: string;
      leads?: Record<Slot, string[]>;
    };
    if (!data?.teams || typeof data.teams !== "object") return null;
    return {
      replayId: row.replay_id ?? row.id,
      replayUrl: data.replayUrl,
      uploadTime: row.uploadtime ?? undefined,
      players: { p1: row.p1_name, p2: row.p2_name },
      teams: data.teams,
      leads: data.leads,
      winner: row.winner_id ?? undefined,
    };
  } catch {
    return null;
  }
}
