export interface PokemonSet {
  /** Especie mostrada (incluye formas/megas si se revelaron) */
  species: string;
  /** Ítem revelado en la replay (undefined si nunca se reveló) */
  item?: string;
  ability?: string;
  teraType?: string;
  moves: string[];
}

export interface ScoutedTeam {
  /** id de la replay, ej: "smogtours-gen7ou-951680" */
  replayId: string;
  replayUrl: string;
  format: string;
  /** Nombre exacto del jugador scouteado en esta replay */
  playerName: string;
  opponentName: string;
  uploadTime?: number;
  /** true si el jugador scouteado ganó, false si perdió, undefined si no se sabe (empate/corte) */
  won?: boolean;
  /** De dónde salió esta replay (solo Smogon Scouter) */
  source?: "post" | "reconstruido" | "publica";
  /** Torneo/serie de la que salió la replay, ej: "LCPL XV" ("Públicas" para la API) */
  tournament?: string;
  team: PokemonSet[];
  /** Pokémon de apertura según el log de batalla; nunca se infiere del orden del preview. */
  leads?: string[];
  /** Equipo revelado del rival en esta replay */
  opponentTeam?: PokemonSet[];
  /** Pokémon de apertura del rival según el log de batalla */
  opponentLeads?: string[];
}

export interface SmogonScoutParams {
  smogonUser: string;
  /** Alts conocidas en Showdown (opcional) */
  alts: string[];
  format: string;
  /** Fechas YYYY-MM-DD (opcionales) */
  from: string;
  to: string;
  /** Ignorar cobertura/equipos guardados y re-scoutear todo el rango */
  fullRescan?: boolean;
}

export interface ScoutProgress {
  checked: number;
  total: number;
  found: number;
}

export interface ScoutParams {
  usernames: string[];
  format: string;
  start: number;
  end: number;
}
