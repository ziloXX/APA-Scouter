import type { PokemonSet } from "../types";

interface TrackedMon {
  set: PokemonSet;
  /** nicknames que apuntan a este pokemon (por slot "p1a: Nick" sin el slot) */
  nicknames: Set<string>;
  /** true mientras está transformado (Ditto/Mew): sus movimientos no son suyos */
  transformed?: boolean;
}

/** Z-moves: el nombre del ataque revela qué cristal lleva el Pokémon */
const ZMOVE_CRYSTALS: Record<string, string> = {
  "Breakneck Blitz": "Normalium Z",
  "All-Out Pummeling": "Fightinium Z",
  "Supersonic Skystrike": "Flyinium Z",
  "Acid Downpour": "Poisonium Z",
  "Tectonic Rage": "Groundium Z",
  "Continental Crush": "Rockium Z",
  "Savage Spin-Out": "Buginium Z",
  "Never-Ending Nightmare": "Ghostium Z",
  "Corkscrew Crash": "Steelium Z",
  "Inferno Overdrive": "Firium Z",
  "Hydro Vortex": "Waterium Z",
  "Bloom Doom": "Grassium Z",
  "Gigavolt Havoc": "Electrium Z",
  "Shattered Psyche": "Psychium Z",
  "Subzero Slammer": "Icium Z",
  "Devastating Drake": "Dragonium Z",
  "Black Hole Eclipse": "Darkinium Z",
  "Twinkle Tackle": "Fairium Z",
  Catastropika: "Pikanium Z",
  "10,000,000 Volt Thunderbolt": "Pikashunium Z",
  "Stoked Sparksurfer": "Aloraichium Z",
  "Extreme Evoboost": "Eevium Z",
  "Pulverizing Pancake": "Snorlium Z",
  "Genesis Supernova": "Mewnium Z",
  "Sinister Arrow Raid": "Decidium Z",
  "Malicious Moonsault": "Incinium Z",
  "Oceanic Operetta": "Primarium Z",
  "Splintered Stormshards": "Lycanium Z",
  "Let's Snuggle Forever": "Mimikium Z",
  "Clangorous Soulblaze": "Kommonium Z",
  "Guardian of Alola": "Tapunium Z",
  "Searing Sunraze Smash": "Solganium Z",
  "Menacing Moonraze Maelstrom": "Lunalium Z",
  "Light That Burns the Sky": "Ultranecrozium Z",
  "Soul-Stealing 7-Star Strike": "Marshadium Z",
};

interface PlayerTeam {
  mons: TrackedMon[];
}

/** Quita nivel/género de un string de detalles: "Charizard, L82, M" -> "Charizard" */
function speciesFromDetails(details: string): string {
  return details.split(",")[0].trim();
}

/** "p1a: Ferro" -> { player: "p1", nick: "Ferro" } */
function parsePokemonRef(ref: string): { player: string; nick: string } | null {
  const m = ref.match(/^(p[12])[a-z]?: (.*)$/);
  if (!m) return null;
  return { player: m[1], nick: m[2] };
}

function baseSpecies(species: string): string {
  // "Charizard-Mega-X" -> "Charizard", "Gastrodon-East" -> "Gastrodon"
  return species.split("-")[0];
}

/**
 * Parsea el log de una replay de Showdown y devuelve los equipos de ambos jugadores,
 * con toda la información revelada (ítems, movimientos, habilidades, teras).
 */
export function parseReplayLog(log: string): {
  players: Record<string, string>; // p1 -> nombre
  teams: Record<string, PokemonSet[]>; // p1 -> equipo
  leads: Record<string, string[]>;
  winner?: string; // nombre del ganador (undefined si empate o replay cortada)
} {
  const players: Record<string, string> = {};
  let winner: string | undefined;
  let opening = true;
  const leadSlots = new Map<string, string>();
  const teams: Record<string, PlayerTeam> = { p1: { mons: [] }, p2: { mons: [] } };

  const findByNick = (player: string, nick: string): TrackedMon | undefined =>
    teams[player]?.mons.find((m) => m.nicknames.has(nick));

  /** Encuentra (o crea) el pokemon correspondiente a un switch-in y registra su nickname */
  const resolveSwitch = (player: string, nick: string, details: string): TrackedMon | undefined => {
    const team = teams[player];
    if (!team) return undefined;
    const species = speciesFromDetails(details);
    let mon = findByNick(player, nick);
    if (mon) {
      mon.transformed = false; // Transform termina al salir del campo
      // Formas que cambian al entrar/salir (ej. Zoroark reveal) — actualiza especie si difiere
      if (mon.set.species !== species && baseSpecies(mon.set.species) !== baseSpecies(species)) {
        mon.set.species = species;
      }
      return mon;
    }
    // Buscar por especie entre los que aún no tienen nickname asignado a este nick
    mon = team.mons.find(
      (m) =>
        m.set.species === species ||
        baseSpecies(m.set.species) === baseSpecies(species)
    );
    if (!mon) {
      mon = { set: { species, moves: [] }, nicknames: new Set() };
      team.mons.push(mon);
    } else if (mon.set.species !== species) {
      // El preview da la base; el switch revela la forma real (ej. Rotom-Wash)
      mon.set.species = species;
    }
    mon.nicknames.add(nick);
    return mon;
  };

  const setItem = (mon: TrackedMon | undefined, item: string, overwrite = false) => {
    if (!mon || !item) return;
    if (overwrite || !mon.set.item) mon.set.item = item;
  };

  for (const rawLine of log.split("\n")) {
    if (!rawLine.startsWith("|")) continue;
    const parts = rawLine.split("|");
    const cmd = parts[1];

    switch (cmd) {
      case "turn": {
        opening = false;
        break;
      }
      case "win": {
        // |win|Nombre del jugador
        winner = parts[2];
        break;
      }
      case "player": {
        // |player|p1|Nombre|avatar|rating
        const [, , slot, name] = parts;
        if (slot && name && !players[slot]) players[slot] = name;
        break;
      }
      case "poke": {
        // |poke|p1|Charizard, M|item
        const [, , slot, details] = parts;
        const team = teams[slot];
        if (team) {
          team.mons.push({
            set: { species: speciesFromDetails(details), moves: [] },
            nicknames: new Set(),
          });
        }
        break;
      }
      case "switch":
      case "drag":
      case "replace": {
        // |switch|p1a: Nick|Charizard, L82, M|100/100
        const ref = parsePokemonRef(parts[2]);
        if (ref) {
          resolveSwitch(ref.player, ref.nick, parts[3] ?? "");
          const slot = parts[2].split(":")[0];
          if (opening && cmd === "switch" && !leadSlots.has(slot)) leadSlots.set(slot, speciesFromDetails(parts[3] ?? ""));
        }
        break;
      }
      case "detailschange": {
        // Mega/forma permanente: |detailschange|p1a: Nick|Charizard-Mega-X, L82, M
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        if (mon) mon.set.species = speciesFromDetails(parts[3] ?? "");
        break;
      }
      case "move": {
        opening = false;
        // |move|p1a: Nick|Flare Blitz|p2a: Rival
        const ref = parsePokemonRef(parts[2]);
        const moveName = parts[3];
        if (!ref || !moveName || moveName === "Struggle") break;
        const mon = findByNick(ref.player, ref.nick);
        if (!mon) break;
        // Un Z-move no es un movimiento del set, pero revela el cristal
        const crystal = ZMOVE_CRYSTALS[moveName];
        if (crystal) {
          setItem(mon, crystal, true);
          break;
        }
        // Transformado (Ditto): los movimientos que usa son del rival
        if (mon.transformed) break;
        // Movimientos llamados por otro: Copycat/Metronome/etc no son suyos
        // (Sleep Talk sí: llama movimientos del propio set)
        const calledBy = rawLine.match(/\[from\]\s*move: ([^|\n]+)/)?.[1]?.trim();
        if (calledBy && calledBy !== "Sleep Talk") break;
        if (!mon.set.moves.includes(moveName) && mon.set.moves.length < 4) {
          mon.set.moves.push(moveName);
        }
        break;
      }
      case "-transform": {
        // |-transform|p1a: Ditto|p2a: Rival
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        if (mon) mon.transformed = true;
        break;
      }
      case "-ability": {
        // |-ability|p1a: Nick|Intimidate  (o con [from] ability: Trace|[of] p2a: Rival)
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        if (rawLine.includes("[from] ability: Trace")) {
          // Porygon copió la habilidad del rival: su habilidad real es Trace,
          // y de paso el RIVAL reveló la suya (parts[3])
          if (mon) mon.set.ability = "Trace";
          const ofRef = rawLine.match(/\[of\] (p[12][a-z]?: [^|\n]+?)\s*(?:\||$)/);
          if (ofRef) {
            const src = parsePokemonRef(ofRef[1].trim());
            const srcMon = src && findByNick(src.player, src.nick);
            if (srcMon && !srcMon.set.ability) srcMon.set.ability = parts[3];
          }
        } else if (mon && !mon.set.ability) {
          mon.set.ability = parts[3];
        }
        break;
      }
      case "-activate": {
        // |-activate|p1a: Nick|item: Custap Berry  /  |-activate|p1a: Nick|ability: Sturdy
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        const what = parts[3] ?? "";
        if (what.startsWith("item: ")) {
          setItem(mon, what.slice("item: ".length));
        } else if (what.startsWith("ability: ") && mon && !mon.set.ability) {
          mon.set.ability = what.slice("ability: ".length);
        }
        break;
      }
      case "-item": {
        // |-item|p1a: Nick|Leftovers  (revelado; con [from] puede venir de Trick)
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        // Si viene de Trick/Switcheroo el ítem pudo ser intercambiado: solo llenar si no se conocía
        setItem(mon, parts[3]);
        break;
      }
      case "-enditem": {
        // |-enditem|p1a: Nick|Focus Sash|[from] ...
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        setItem(mon, parts[3]);
        break;
      }
      case "-mega": {
        // |-mega|p1a: Nick|Charizard|Charizardite X
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        setItem(mon, parts[4], true);
        break;
      }
      case "-primal": {
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        if (mon) {
          const base = baseSpecies(mon.set.species);
          if (base === "Groudon") setItem(mon, "Red Orb", true);
          if (base === "Kyogre") setItem(mon, "Blue Orb", true);
        }
        break;
      }
      case "-terastallize": {
        // |-terastallize|p1a: Nick|Water
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        if (mon) mon.set.teraType = parts[3];
        break;
      }
      case "-burst": {
        // Ultra Necrozma: |-burst|p1a: Nick|Necrozma-Ultra|Ultranecrozium Z
        const ref = parsePokemonRef(parts[2]);
        if (!ref) break;
        const mon = findByNick(ref.player, ref.nick);
        setItem(mon, parts[4], true);
        break;
      }
    }

    // ---- Revelados indirectos, presentes en cualquier línea ----
    // "[from] item: X" / "[from] ability: X": el efecto lo causó el ítem/habilidad
    // del sujeto de la línea, o del Pokémon en "[of]" si está presente
    // (ej: |-heal|...|[from] item: Leftovers  ·  |-damage|...|[from] item: Rocky Helmet|[of] p2a: Y
    //      |-weather|Sandstorm|[from] ability: Sand Stream|[of] p1a: Tyranitar)
    const effectOwner = (): TrackedMon | undefined => {
      const of = rawLine.match(/\[of\] (p[12][a-z]?: [^|\n]+?)\s*(?:\||$)/);
      const refStr = of ? of[1].trim() : parts[2];
      const ref = refStr ? parsePokemonRef(refStr) : null;
      return ref ? findByNick(ref.player, ref.nick) : undefined;
    };
    const fromItem = rawLine.match(/\[from\] item: ([^|\n]+?)\s*(?:\||$)/);
    if (fromItem) setItem(effectOwner(), fromItem[1].trim());
    if (cmd !== "-ability") {
      const fromAbility = rawLine.match(/\[from\] ability: ([^|\n]+?)\s*(?:\||$)/);
      if (fromAbility) {
        const owner = effectOwner();
        if (owner && !owner.set.ability) owner.set.ability = fromAbility[1].trim();
      }
    }
  }

  return {
    players,
    teams: { p1: teams.p1.mons.map((m) => m.set), p2: teams.p2.mons.map((m) => m.set) },
    leads: Object.fromEntries(["p1", "p2"].map((p) => [p, [...leadSlots].filter(([slot]) => slot.startsWith(p)).map(([, species]) => species)])),
    winner,
  };
}
