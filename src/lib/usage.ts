import type { ScoutedTeam } from "../types";
import { normalizeBattleForm } from "./species";

export interface UsageRow {
  /** Especies del combo (1 a 6), orden alfabético */
  combo: string[];
  /** Cantidad de teams en los que apareció el combo */
  use: number;
  /** use / total de teams */
  usagePct: number;
  /** % de victorias entre las partidas con resultado conocido (null si ninguna) */
  winPct: number | null;
}

export interface MoveUsage {
  move: string;
  count: number;
  /** % de las apariciones del Pokémon en las que reveló este movimiento */
  pct: number;
}

export interface MoveUsageRow {
  species: string;
  /** Cantidad de teams en los que apareció el Pokémon */
  use: number;
  moves: MoveUsage[];
}

export interface LeadUsageRow extends UsageRow {
  /** Cantidad de partidas (con lead conocido) donde llevó ese Pokémon en el equipo */
  teamUse: number;
  /** Porcentaje de veces que abre de lead cuando lo lleva en el equipo */
  leadRatePct: number;
}

export type MatchupSort = "worst" | "best" | "use";

export interface MatchupRow extends UsageRow {
  wins: number;
  losses: number;
  withResult: number;
  /** Winrate suavizado hacia el winrate general del scouteado para ponderar por tamaño de muestra */
  score: number;
  /** Diferencia en puntos porcentuales frente al winrate general del scouteado */
  deltaPct: number | null;
  /** Partidas contra este Pokémon o core rival, de la más nueva a la más vieja */
  games: ScoutedTeam[];
}

export interface MatchupSummary {
  totalWithOpponent: number;
  wins: number;
  losses: number;
  baseWinPct: number | null;
  rows: MatchupRow[];
}

export function computeLeadUsage(teams: ScoutedTeam[]): LeadUsageRow[] {
  const withLeads = teams.filter((t) => t.leads?.length);
  const appearances = new Map<string, number>();
  for (const game of withLeads) {
    const seen = new Set<string>();
    for (const mon of game.team) seen.add(normalizeBattleForm(mon.species));
    for (const sp of game.leads!) seen.add(normalizeBattleForm(sp));
    for (const sp of seen) appearances.set(sp, (appearances.get(sp) ?? 0) + 1);
  }

  return computeUsage(
    withLeads.map((t) => ({
      ...t,
      team: t.leads!.map((species) => ({ species, moves: [] })),
    })),
    1,
  ).map((row) => {
    const teamUse = Math.max(row.use, appearances.get(normalizeBattleForm(row.combo[0])) ?? row.use);
    return {
      ...row,
      teamUse,
      leadRatePct: teamUse > 0 ? (row.use / teamUse) * 100 : 0,
    };
  });
}

export interface ItemUsageRow {
  species: string;
  use: number;
  unrevealed: number;
  items: Array<{ item: string; count: number; pct: number }>;
}

export function computeItemUsage(teams: ScoutedTeam[]): ItemUsageRow[] {
  const map = new Map<string, { use: number; unrevealed: number; items: Map<string, number> }>();
  for (const game of teams)
    for (const mon of game.team) {
      if (!map.has(mon.species)) map.set(mon.species, { use: 0, unrevealed: 0, items: new Map() });
      const entry = map.get(mon.species)!;
      entry.use++;
      if (mon.item) entry.items.set(mon.item, (entry.items.get(mon.item) ?? 0) + 1);
      else entry.unrevealed++;
    }
  return [...map]
    .map(([species, entry]) => ({
      species,
      use: entry.use,
      unrevealed: entry.unrevealed,
      items: [...entry.items]
        .map(([item, count]) => ({ item, count, pct: (count / entry.use) * 100 }))
        .sort((a, b) => b.count - a.count || a.item.localeCompare(b.item)),
    }))
    .sort((a, b) => b.use - a.use || a.species.localeCompare(b.species));
}

/**
 * Usage de movimientos por Pokémon: cuántas veces usó cada Pokémon y, dentro de
 * cada uno, qué movimientos reveló más seguido. Ordenado por uso descendente.
 */
export function computeMoveUsage(teams: ScoutedTeam[]): MoveUsageRow[] {
  const map = new Map<string, { use: number; moves: Map<string, number> }>();

  for (const t of teams) {
    for (const mon of t.team) {
      let entry = map.get(mon.species);
      if (!entry) {
        entry = { use: 0, moves: new Map() };
        map.set(mon.species, entry);
      }
      entry.use++;
      for (const mv of mon.moves) {
        entry.moves.set(mv, (entry.moves.get(mv) ?? 0) + 1);
      }
    }
  }

  return [...map.entries()]
    .map(([species, e]) => ({
      species,
      use: e.use,
      moves: [...e.moves.entries()]
        .map(([move, count]) => ({ move, count, pct: (count / e.use) * 100 }))
        .sort((a, b) => b.count - a.count || a.move.localeCompare(b.move)),
    }))
    .sort((a, b) => b.use - a.use || a.species.localeCompare(b.species));
}

/** Genera todas las combinaciones de tamaño k de un array (orden estable) */
function* combinations<T>(items: T[], k: number, start = 0): Generator<T[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = start; i <= items.length - k; i++) {
    for (const rest of combinations(items, k - 1, i + 1)) {
      yield [items[i], ...rest];
    }
  }
}

/**
 * Calcula la tabla de usage sobre los teams scouteados.
 * comboSize=1 analiza Pokémon sueltos; 2..6 analiza combos de Pokémon usados juntos.
 */
export function computeUsage(teams: ScoutedTeam[], comboSize: number): UsageRow[] {
  const map = new Map<string, { combo: string[]; use: number; wins: number; withResult: number }>();

  for (const t of teams) {
    const species = [...new Set(t.team.map((m) => m.species))].sort((a, b) => a.localeCompare(b));
    for (const combo of combinations(species, comboSize)) {
      const key = combo.join("|");
      let entry = map.get(key);
      if (!entry) {
        entry = { combo, use: 0, wins: 0, withResult: 0 };
        map.set(key, entry);
      }
      entry.use++;
      if (t.won !== undefined) {
        entry.withResult++;
        if (t.won) entry.wins++;
      }
    }
  }

  const total = teams.length;
  return [...map.values()]
    .map((e) => ({
      combo: e.combo,
      use: e.use,
      usagePct: total > 0 ? (e.use / total) * 100 : 0,
      winPct: e.withResult > 0 ? (e.wins / e.withResult) * 100 : null,
    }))
    .sort(
      (a, b) => b.use - a.use || (b.winPct ?? -1) - (a.winPct ?? -1) || a.combo.join().localeCompare(b.combo.join()),
    );
}

/**
 * Calcula cómo le fue al jugador scouteado frente a los Pokémon o cores (1..6)
 * que usaron sus rivales, ponderando el orden por tamaño de muestra.
 */
export function computeMatchups(
  teams: ScoutedTeam[],
  comboSize: number,
  sort: MatchupSort = "worst",
  minGames = 1,
): MatchupSummary {
  const withOpp = teams.filter((t) => t.opponentTeam && t.opponentTeam.length > 0);
  let totalWins = 0;
  let totalLosses = 0;
  for (const t of withOpp) {
    if (t.won === true) totalWins++;
    else if (t.won === false) totalLosses++;
  }
  const totalDecided = totalWins + totalLosses;
  const baseWinPct = totalDecided > 0 ? (totalWins / totalDecided) * 100 : null;
  const priorWr = totalDecided > 0 ? totalWins / totalDecided : 0.5;
  const PRIOR_WEIGHT = 3;

  const map = new Map<
    string,
    { combo: string[]; use: number; wins: number; losses: number; withResult: number; games: ScoutedTeam[] }
  >();

  for (const t of withOpp) {
    const species = [...new Set(t.opponentTeam!.map((m) => m.species))].sort((a, b) => a.localeCompare(b));
    if (species.length < comboSize) continue;
    for (const combo of combinations(species, comboSize)) {
      const key = combo.join("|");
      let entry = map.get(key);
      if (!entry) {
        entry = { combo, use: 0, wins: 0, losses: 0, withResult: 0, games: [] };
        map.set(key, entry);
      }
      entry.use++;
      entry.games.push(t);
      if (t.won !== undefined) {
        entry.withResult++;
        if (t.won) entry.wins++;
        else entry.losses++;
      }
    }
  }

  const totalWithOpponent = withOpp.length;
  const rows: MatchupRow[] = [];
  for (const e of map.values()) {
    if (e.use < minGames) continue;
    const winPct = e.withResult > 0 ? (e.wins / e.withResult) * 100 : null;
    const score = (e.wins + PRIOR_WEIGHT * priorWr) / (e.withResult + PRIOR_WEIGHT);
    const deltaPct = winPct !== null && baseWinPct !== null ? winPct - baseWinPct : null;
    const games = [...e.games].sort(
      (a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0) || b.replayId.localeCompare(a.replayId),
    );
    rows.push({
      combo: e.combo,
      use: e.use,
      usagePct: totalWithOpponent > 0 ? (e.use / totalWithOpponent) * 100 : 0,
      winPct,
      wins: e.wins,
      losses: e.losses,
      withResult: e.withResult,
      score,
      deltaPct,
      games,
    });
  }

  rows.sort((a, b) => {
    if (sort === "use") {
      return (
        b.use - a.use ||
        (a.withResult > 0 ? a.score : 2) - (b.withResult > 0 ? b.score : 2) ||
        a.combo.join().localeCompare(b.combo.join())
      );
    }
    const aHas = a.withResult > 0 ? 0 : 1;
    const bHas = b.withResult > 0 ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    if (sort === "best") {
      return b.score - a.score || b.wins - a.wins || b.use - a.use || a.combo.join().localeCompare(b.combo.join());
    }
    return a.score - b.score || b.losses - a.losses || b.use - a.use || a.combo.join().localeCompare(b.combo.join());
  });

  return { totalWithOpponent, wins: totalWins, losses: totalLosses, baseWinPct, rows };
}
