import type { PokemonSet, ScoutedTeam } from "../types";

export interface TeamGroup {
  /** Equipo "fusionado": unión de todo lo revelado en las partidas del grupo */
  team: ScoutedTeam;
  /** Las partidas individuales, de la más nueva a la más vieja */
  games: ScoutedTeam[];
}

/**
 * Agrupa partidas jugadas con el mismo equipo (mismas 6 especies) y fusiona la
 * información revelada: movimientos = unión de todos los vistos; ítem/habilidad/
 * tera = el primero conocido. SOLO afecta la visualización de la vista Equipos:
 * los cálculos de Usage/Moves siempre usan las partidas sin agrupar.
 */
export function groupTeams(results: ScoutedTeam[]): TeamGroup[] {
  const map = new Map<string, ScoutedTeam[]>();
  for (const t of results) {
    const key =
      t.team.length > 0
        ? t.team
            .map((m) => m.species)
            .sort()
            .join("|")
        : t.replayId; // equipo vacío: no agrupar
    const arr = map.get(key);
    if (arr) arr.push(t);
    else map.set(key, [t]);
  }

  return [...map.values()]
    .map((games) => {
      const sorted = [...games].sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0));
      return { team: mergeGames(sorted), games: sorted };
    })
    .sort((a, b) => (b.team.uploadTime ?? 0) - (a.team.uploadTime ?? 0));
}

/** Fusiona los datos revelados de varias partidas del mismo equipo */
function mergeGames(games: ScoutedTeam[]): ScoutedTeam {
  const latest = games[0];
  if (games.length === 1) return latest;

  const bySpecies = new Map<string, PokemonSet>();
  const order: string[] = [];
  for (const g of games) {
    for (const mon of g.team) {
      let merged = bySpecies.get(mon.species);
      if (!merged) {
        merged = { species: mon.species, moves: [] };
        bySpecies.set(mon.species, merged);
        order.push(mon.species);
      }
      merged.item ??= mon.item;
      merged.ability ??= mon.ability;
      merged.teraType ??= mon.teraType;
      for (const mv of mon.moves) {
        if (!merged.moves.includes(mv)) merged.moves.push(mv);
      }
    }
  }

  return { ...latest, team: order.map((s) => bySpecies.get(s)!) };
}
