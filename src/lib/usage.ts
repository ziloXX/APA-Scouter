import type { ScoutedTeam } from "../types";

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

export function computeLeadUsage(teams: ScoutedTeam[]): UsageRow[] {
  return computeUsage(
    teams
      .filter((t) => t.leads?.length)
      .map((t) => ({
        ...t,
        team: t.leads!.map((species) => ({ species, moves: [] })),
      })),
    1,
  );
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
