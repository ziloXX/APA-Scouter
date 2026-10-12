import { useMemo, useState } from "react";
import { groupTeams, type TeamGroup } from "../lib/groupTeams";
import { toId } from "../lib/normalize";
import type { ScoutedTeam } from "../types";

const yearOf = (uploadTime: number) => new Date(uploadTime * 1000).getFullYear();

/** Conteo por clave, de mayor a menor. */
function countBy(results: ScoutedTeam[], key: (team: ScoutedTeam) => string | undefined): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const team of results) {
    const value = key(team);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

const toggled = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

/**
 * Filtros del análisis. Torneo, alt y año definen la base de todas las vistas;
 * el filtro de Pokémon, el agrupado y la paginación son solo de la vista Equipos.
 * Cambiar cualquier filtro vuelve a la primera página.
 */
export function useAnalysisFilters(results: ScoutedTeam[]) {
  const [hiddenTournaments, setHiddenTournaments] = useState<Set<string>>(new Set());
  const [hiddenAlts, setHiddenAlts] = useState<Set<string>>(new Set());
  const [fromYear, setFromYear] = useState<number | null>(null);
  const [pokeFilter, setPokeFilter] = useState<string[]>([]);
  const [groupRepeats, setGroupRepeats] = useState(true);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);

  const tournaments = useMemo(() => countBy(results, (r) => r.tournament), [results]);
  const alts = useMemo(() => countBy(results, (r) => r.playerName), [results]);
  const years = useMemo(
    () => [...new Set(results.filter((r) => r.uploadTime).map((r) => yearOf(r.uploadTime!)))].sort((a, b) => a - b),
    [results],
  );
  const minYear = years[0] ?? 0;
  const maxYear = years[years.length - 1] ?? 0;

  const baseResults = useMemo(() => {
    let out = results;
    if (hiddenTournaments.size > 0) out = out.filter((r) => !hiddenTournaments.has(r.tournament ?? ""));
    if (hiddenAlts.size > 0) out = out.filter((r) => !hiddenAlts.has(r.playerName));
    // Las partidas sin fecha se conservan: no hay dato para descartarlas
    if (fromYear !== null && fromYear > minYear)
      out = out.filter((r) => !r.uploadTime || yearOf(r.uploadTime) >= fromYear);
    return out;
  }, [results, hiddenTournaments, hiddenAlts, fromYear, minYear]);

  /** Especies vistas en los equipos del rival, para autocompletar el filtro */
  const allSpecies = useMemo(
    () => [...new Set(baseResults.flatMap((r) => r.team.map((m) => m.species)))].sort((a, b) => a.localeCompare(b)),
    [baseResults],
  );

  const filteredResults = useMemo(
    () =>
      pokeFilter.length === 0
        ? baseResults
        : baseResults.filter((r) => pokeFilter.every((sp) => r.team.some((m) => m.species === sp))),
    [baseResults, pokeFilter],
  );

  /** Filas de la vista Equipos: grupos (equipos repetidos fusionados) o partidas sueltas */
  const teamRows: TeamGroup[] = useMemo(
    () => (groupRepeats ? groupTeams(filteredResults) : filteredResults.map((t) => ({ team: t, games: [t] }))),
    [filteredResults, groupRepeats],
  );
  const totalPages = Math.max(1, Math.ceil(teamRows.length / pageSize));
  const currentPage = Math.min(page, totalPages - 1);
  const visible = useMemo(
    () => teamRows.slice(currentPage * pageSize, (currentPage + 1) * pageSize),
    [teamRows, currentPage, pageSize],
  );

  const resetPage =
    <T>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(0);
    };

  return {
    tournaments,
    alts,
    years,
    minYear,
    maxYear,
    activeYear: fromYear ?? minYear,
    hiddenTournaments,
    hiddenAlts,
    pokeFilter,
    groupRepeats,
    baseResults,
    filteredResults,
    allSpecies,
    teamRows,
    visible,
    page: currentPage,
    totalPages,
    pageSize,
    toggleTournament: (name: string) => {
      setHiddenTournaments(toggled(hiddenTournaments, name));
      setPage(0);
    },
    toggleAlt: (name: string) => {
      setHiddenAlts(toggled(hiddenAlts, name));
      setPage(0);
    },
    setFromYear: resetPage(setFromYear),
    setGroupRepeats: resetPage(setGroupRepeats),
    setPageSize: resetPage(setPageSize),
    setPage,
    /** Agrega una especie al filtro si existe en los resultados (sin importar mayúsculas/espacios). */
    addPokemon(raw: string) {
      const match = allSpecies.find((sp) => toId(sp) === toId(raw));
      if (match && !pokeFilter.includes(match)) {
        setPokeFilter([...pokeFilter, match]);
        setPage(0);
      }
      return Boolean(match);
    },
    removePokemon: (species: string) => {
      setPokeFilter(pokeFilter.filter((s) => s !== species));
      setPage(0);
    },
  };
}

export type AnalysisFilters = ReturnType<typeof useAnalysisFilters>;
