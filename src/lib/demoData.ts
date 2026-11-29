import { toId } from "./normalize";
import type { Mode } from "../hooks/useScoutRunner";
import type { ScoutParams, ScoutedTeam, SmogonScoutParams } from "../types";

export type DemoScenarioId = "livetour-bkc" | "smogon-soulwind" | "smogon-finchinator";

export interface DemoScenario {
  id: DemoScenarioId;
  mode: Mode;
  badge: string;
  title: string;
  description: string;
  liveTourParams?: ScoutParams;
  smogonParams?: SmogonScoutParams;
}

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "livetour-bkc",
    mode: "livetour",
    badge: "Live Tours en vivo",
    title: "BKC · gen7ou (559160–559240)",
    description:
      "Barre 81 replays reales directo contra Pokémon Showdown en vivo para mostrar la velocidad del Live Tours Scouter.",
    liveTourParams: {
      usernames: ["BKC"],
      format: "gen7ou",
      start: 559160,
      end: 559240,
    },
  },
  {
    id: "smogon-soulwind",
    mode: "smogon",
    badge: "Scout nuevo reciente",
    title: "SoulWind · gen9ou (desde 2026-06-01)",
    description:
      "Jugador sin caché previo: muestra el tiempo real descargando y analizando sus partidas recientes desde Showdown.",
    smogonParams: {
      smogonUser: "SoulWind",
      alts: [],
      format: "gen9ou",
      from: "2026-06-01",
      to: "",
      fullRescan: false,
    },
  },
  {
    id: "smogon-finchinator",
    mode: "smogon",
    badge: "Cacheado + refresco en vivo",
    title: "Finchinator · gen9ou (desde 2025-01-01)",
    description: "Abre al instante el historial 2025 ya guardado y busca sus partidas reales de 2026 en segundo plano.",
    smogonParams: {
      smogonUser: "Finchinator",
      alts: [],
      format: "gen9ou",
      from: "2025-01-01",
      to: "",
      fullRescan: false,
    },
  },
];

export function getDemoScenario(id?: string | null): DemoScenario {
  return DEMO_SCENARIOS.find((s) => s.id === id) ?? DEMO_SCENARIOS[0];
}

export function matchDemoLiveTour(params: ScoutParams): DemoScenario | null {
  const users = params.usernames.map(toId).filter(Boolean);
  const lo = Math.min(params.start, params.end);
  const hi = Math.max(params.start, params.end);
  if (users.length === 1 && users[0] === "bkc" && params.format === "gen7ou" && lo === 559160 && hi === 559240) {
    return DEMO_SCENARIOS[0];
  }
  return null;
}

export function matchDemoSmogon(params: SmogonScoutParams): DemoScenario | null {
  const userId = toId(params.smogonUser);
  if (params.format !== "gen9ou") return null;
  if (userId === "soulwind") return DEMO_SCENARIOS[1];
  if (userId === "finchinator") return DEMO_SCENARIOS[2];
  return null;
}

export const FINCHINATOR_2025_CACHE: ScoutedTeam[] = [
  {
    replayId: "smogtours-gen9ou-892388",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-892388",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "liz triangle",
    uploadTime: 1765155774,
    won: true,
    team: [
      {
        species: "Ogerpon-Teal-Tera",
        moves: ["Knock Off", "Swords Dance", "Ivy Cudgel"],
        teraType: "Grass",
        ability: "Embody Aspect (Teal)",
      },
      {
        species: "Heatran",
        moves: ["Stealth Rock", "Magma Storm", "Earth Power"],
        item: "Leftovers",
      },
      {
        species: "Slowking-Galar",
        moves: ["Surf", "Chilly Reception", "Future Sight"],
      },
      {
        species: "Zamazenta",
        moves: ["Close Combat"],
        ability: "Dauntless Shield",
      },
      {
        species: "Zapdos",
        moves: ["Hurricane", "Discharge", "Roost"],
        ability: "Static",
      },
      {
        species: "Gliscor",
        moves: ["Toxic"],
        item: "Toxic Orb",
        ability: "Poison Heal",
      },
    ],
    leads: ["Zapdos"],
    source: "post",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-888080",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-888080",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "Baddy",
    uploadTime: 1763306350,
    won: false,
    team: [
      {
        species: "Ogerpon",
        moves: ["Ivy Cudgel", "Encore"],
        teraType: "Grass",
        ability: "Embody Aspect (Teal)",
      },
      {
        species: "Heatran",
        moves: ["Magma Storm", "Will-O-Wisp", "Earth Power"],
        item: "Leftovers",
      },
      {
        species: "Slowking-Galar",
        moves: ["Surf", "Chilly Reception"],
      },
      {
        species: "Zamazenta",
        moves: ["Ice Fang", "Close Combat"],
        ability: "Dauntless Shield",
      },
      {
        species: "Zapdos",
        moves: ["Discharge", "Hurricane"],
        ability: "Static",
      },
      {
        species: "Gliscor",
        moves: [],
        item: "Toxic Orb",
      },
    ],
    leads: ["Heatran"],
    source: "reconstruido",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-886789",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-886789",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "ABR",
    uploadTime: 1762721026,
    won: false,
    team: [
      {
        species: "Gholdengo",
        moves: ["Trick"],
      },
      {
        species: "Samurott-Hisui",
        moves: ["Ceaseless Edge", "Sucker Punch"],
      },
      {
        species: "Gliscor",
        moves: ["Earthquake"],
        item: "Toxic Orb",
        ability: "Poison Heal",
      },
      {
        species: "Pecharunt",
        moves: ["Foul Play"],
        teraType: "Dark",
      },
      {
        species: "Great Tusk",
        moves: [],
      },
      {
        species: "Corviknight",
        moves: ["Brave Bird", "U-turn"],
        ability: "Pressure",
        item: "Leftovers",
      },
    ],
    leads: ["Samurott-Hisui"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-885271",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-885271",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "sire clod",
    uploadTime: 1762120924,
    won: true,
    team: [
      {
        species: "Weezing-Galar",
        moves: ["Toxic Spikes"],
        ability: "Neutralizing Gas",
      },
      {
        species: "Gliscor",
        moves: [],
      },
      {
        species: "Blissey",
        moves: ["Soft-Boiled", "Stealth Rock", "Seismic Toss", "Calm Mind"],
        item: "Leftovers",
      },
      {
        species: "Corviknight",
        moves: ["Iron Defense", "Body Press"],
        ability: "Pressure",
      },
      {
        species: "Dondozo",
        moves: ["Waterfall"],
        item: "Leftovers",
      },
      {
        species: "Toxapex",
        moves: ["Toxic", "Haze"],
      },
    ],
    leads: ["Gliscor"],
    source: "post",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-883239",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-883239",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "Fusien",
    uploadTime: 1761503545,
    won: false,
    team: [
      {
        species: "Garganacl",
        moves: ["Stealth Rock", "Salt Cure", "Recover", "Protect"],
        item: "Leftovers",
        teraType: "Water",
      },
      {
        species: "Darkrai",
        moves: ["Dark Pulse"],
      },
      {
        species: "Slowking-Galar",
        moves: ["Future Sight", "Toxic", "Chilly Reception", "Sludge Bomb"],
        item: "Heavy-Duty Boots",
      },
      {
        species: "Latios",
        moves: ["Flip Turn", "Trick"],
        item: "Choice Scarf",
      },
      {
        species: "Great Tusk",
        moves: ["Rapid Spin", "Headlong Rush"],
      },
      {
        species: "Corviknight",
        moves: ["U-turn", "Roost", "Body Press", "Iron Defense"],
        ability: "Pressure",
        item: "Rocky Helmet",
      },
    ],
    leads: ["Darkrai"],
    source: "reconstruido",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-881733",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-881733",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "nagoL ♕",
    uploadTime: 1760924007,
    won: false,
    team: [
      {
        species: "Alomomola",
        moves: ["Acrobatics"],
        item: "Eject Button",
      },
      {
        species: "Great Tusk",
        moves: ["Stone Edge", "Close Combat", "Headlong Rush"],
        ability: "Protosynthesis",
      },
      {
        species: "Torkoal",
        moves: ["Earthquake", "Overheat"],
        ability: "Drought",
      },
      {
        species: "Enamorus",
        moves: ["Moonblast", "Tera Blast"],
        teraType: "Stellar",
      },
      {
        species: "Kingambit",
        moves: ["Swords Dance", "Kowtow Cleave", "Iron Head"],
        item: "Leftovers",
        ability: "Supreme Overlord",
      },
      {
        species: "Walking Wake",
        moves: ["Draco Meteor", "Flamethrower", "Hydro Steam", "Flip Turn"],
        ability: "Protosynthesis",
      },
    ],
    leads: ["Torkoal"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-879111",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-879111",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "heileone2",
    uploadTime: 1760281634,
    won: false,
    team: [
      {
        species: "Garchomp",
        moves: ["Dragon Tail"],
        ability: "Rough Skin",
        item: "Rocky Helmet",
      },
      {
        species: "Hatterene",
        moves: ["Nuzzle"],
      },
      {
        species: "Kyurem",
        moves: ["Icicle Spear"],
        ability: "Pressure",
      },
      {
        species: "Gholdengo",
        moves: ["Focus Blast", "Shadow Ball"],
      },
      {
        species: "Darkrai",
        moves: ["Will-O-Wisp"],
        item: "Leftovers",
      },
      {
        species: "Tornadus-Therian",
        moves: ["Knock Off", "U-turn", "Bleakwind Storm"],
        teraType: "Water",
      },
    ],
    leads: ["Tornadus-Therian"],
    source: "post",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-877383",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-877383",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "foolycl",
    uploadTime: 1759684002,
    won: true,
    team: [
      {
        species: "Tornadus-Therian",
        moves: ["U-turn"],
      },
      {
        species: "Walking Wake",
        moves: ["Hydro Steam", "Flip Turn", "Draco Meteor"],
        ability: "Protosynthesis",
        teraType: "Fairy",
      },
      {
        species: "Great Tusk",
        moves: ["Stone Edge"],
        ability: "Protosynthesis",
      },
      {
        species: "Scizor",
        moves: [],
      },
      {
        species: "Ninetales",
        moves: ["Weather Ball", "Healing Wish"],
        ability: "Drought",
      },
      {
        species: "Raging Bolt",
        moves: ["Weather Ball", "Thunderbolt", "Thunderclap"],
        ability: "Protosynthesis",
        item: "Life Orb",
      },
    ],
    leads: ["Ninetales"],
    source: "reconstruido",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-875821",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-875821",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "mako",
    uploadTime: 1759105065,
    won: false,
    team: [
      {
        species: "Rotom-Wash",
        moves: ["Will-O-Wisp", "Hydro Pump", "Volt Switch", "Pain Split"],
        item: "Leftovers",
      },
      {
        species: "Slowking-Galar",
        moves: ["Sludge Bomb", "Chilly Reception", "Psychic Noise", "Future Sight"],
      },
      {
        species: "Kingambit",
        moves: ["Swords Dance", "Kowtow Cleave", "Tera Blast"],
        item: "Leftovers",
        teraType: "Fairy",
        ability: "Supreme Overlord",
      },
      {
        species: "Kyurem",
        moves: ["Substitute", "Freeze-Dry", "Ice Beam"],
        ability: "Pressure",
        item: "Heavy-Duty Boots",
      },
      {
        species: "Iron Treads",
        moves: [],
        item: "Leftovers",
      },
      {
        species: "Zamazenta",
        moves: ["Close Combat", "Crunch"],
        ability: "Dauntless Shield",
      },
    ],
    leads: ["Iron Treads"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-872181",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-872181",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "Electric win",
    uploadTime: 1758232923,
    won: true,
    team: [
      {
        species: "Primarina",
        moves: ["Surf", "Flip Turn"],
      },
      {
        species: "Cinderace",
        moves: [],
      },
      {
        species: "Landorus-Therian",
        moves: ["Taunt", "Earth Power", "Stone Edge", "U-turn"],
        ability: "Intimidate",
      },
      {
        species: "Zamazenta",
        moves: ["Body Press", "Roar", "Crunch"],
        ability: "Dauntless Shield",
        item: "Leftovers",
      },
      {
        species: "Kyurem",
        moves: ["Freeze-Dry", "Substitute"],
        ability: "Pressure",
        teraType: "Ice",
      },
      {
        species: "Kingambit",
        moves: ["Iron Head", "Kowtow Cleave"],
        ability: "Supreme Overlord",
        item: "Leftovers",
      },
    ],
    leads: ["Kyurem"],
    source: "post",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-871674",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-871674",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "ATTRIBUTE",
    uploadTime: 1757904764,
    won: false,
    team: [
      {
        species: "Tornadus-Therian",
        moves: ["Knock Off", "Bleakwind Storm", "Icy Wind", "U-turn"],
      },
      {
        species: "Hatterene",
        moves: ["Psychic Noise", "Pain Split"],
        item: "Rocky Helmet",
      },
      {
        species: "Ting-Lu",
        moves: ["Stealth Rock", "Spikes", "Ruination"],
        ability: "Vessel of Ruin",
        item: "Leftovers",
      },
      {
        species: "Gholdengo",
        moves: ["Trick", "Recover"],
        item: "Choice Scarf",
      },
      {
        species: "Rotom-Wash",
        moves: ["Volt Switch", "Hydro Pump", "Pain Split", "Will-O-Wisp"],
        ability: "Levitate",
        item: "Leftovers",
      },
      {
        species: "Dragonite",
        moves: ["Tera Blast", "Earthquake", "Roost"],
        teraType: "Flying",
      },
    ],
    leads: ["Tornadus-Therian"],
    source: "reconstruido",
    tournament: "SCL V",
  },
  {
    replayId: "smogtours-gen9ou-837641",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-837641",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "aldaine",
    uploadTime: 1745786000,
    won: true,
    team: [
      {
        species: "Zapdos",
        moves: ["Thunder Wave", "Volt Switch"],
      },
      {
        species: "Garganacl",
        moves: ["Recover", "Salt Cure", "Curse"],
        item: "Leftovers",
        teraType: "Water",
      },
      {
        species: "Tinkaton",
        moves: ["Stealth Rock"],
        ability: "Mold Breaker",
        item: "Air Balloon",
      },
      {
        species: "Great Tusk",
        moves: ["Headlong Rush", "Rapid Spin", "Close Combat"],
      },
      {
        species: "Keldeo-Resolute",
        moves: ["Secret Sword"],
      },
      {
        species: "Dragapult",
        moves: ["Hex", "Will-O-Wisp", "U-turn"],
      },
    ],
    leads: ["Zapdos"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-831539",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-831539",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "TPP",
    uploadTime: 1743973880,
    won: true,
    team: [
      {
        species: "Dragapult",
        moves: ["Dragon Darts", "Dragon Dance", "Tera Blast", "Sucker Punch"],
        item: "Life Orb",
        teraType: "Fire",
      },
      {
        species: "Deoxys-Speed",
        moves: ["Knock Off", "Stealth Rock"],
        ability: "Pressure",
        item: "Red Card",
      },
      {
        species: "Ting-Lu",
        moves: ["Ruination", "Earthquake"],
        ability: "Vessel of Ruin",
        item: "Rocky Helmet",
      },
      {
        species: "Zamazenta",
        moves: ["Body Press"],
        ability: "Dauntless Shield",
      },
      {
        species: "Kingambit",
        moves: ["Sucker Punch", "Iron Head"],
        ability: "Supreme Overlord",
        item: "Air Balloon",
      },
      {
        species: "Roaring Moon",
        moves: ["Dragon Dance", "Acrobatics"],
        item: "Booster Energy",
        ability: "Protosynthesis",
      },
    ],
    leads: ["Deoxys-Speed"],
    source: "post",
    tournament: "OST XXI",
  },
  {
    replayId: "gen9ou-2315208266",
    replayUrl: "https://replay.pokemonshowdown.com/gen9ou-2315208266",
    format: "gen9ou",
    playerName: "Finchinator",
    opponentName: "LityL",
    uploadTime: 1741454303,
    won: true,
    team: [
      {
        species: "Landorus-Therian",
        moves: [],
        ability: "Intimidate",
        item: "Rocky Helmet",
      },
      {
        species: "Roaring Moon",
        moves: ["Knock Off", "Dragon Dance", "Earthquake"],
        item: "Booster Energy",
        ability: "Protosynthesis",
        teraType: "Ground",
      },
      {
        species: "Darkrai",
        moves: ["Focus Blast", "Nasty Plot", "Sludge Bomb", "Dark Pulse"],
        item: "Red Card",
      },
      {
        species: "Gholdengo",
        moves: ["Shadow Ball", "Nasty Plot", "Recover"],
        item: "Air Balloon",
      },
      {
        species: "Great Tusk",
        moves: [],
      },
      {
        species: "Kyurem",
        moves: ["Earth Power", "Draco Meteor", "Ice Beam"],
        ability: "Pressure",
      },
    ],
    leads: ["Darkrai"],
    source: "reconstruido",
    tournament: "OST XXI",
  },
];

export const BKC_FALLBACK: ScoutedTeam[] = [
  {
    replayId: "smogtours-gen7ou-559163",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen7ou-559163",
    format: "gen7ou",
    playerName: "BKC",
    opponentName: "eawjieamlee",
    uploadTime: 1619979755,
    won: true,
    team: [
      {
        species: "Hawlucha",
        moves: ["Swords Dance", "Acrobatics"],
        item: "Electric Seed",
      },
      {
        species: "Tapu Koko",
        moves: ["Dazzling Gleam", "Volt Switch"],
        ability: "Electric Surge",
      },
      {
        species: "Medicham-Mega",
        moves: ["High Jump Kick", "Ice Punch"],
        item: "Medichamite",
      },
      {
        species: "Landorus-Therian",
        moves: ["Stealth Rock", "U-turn"],
        ability: "Intimidate",
      },
      {
        species: "Kommo-o",
        moves: ["Earthquake"],
      },
      {
        species: "Magearna",
        moves: ["Iron Head", "Volt Switch"],
      },
    ],
    leads: ["Tapu Koko"],
  },
  {
    replayId: "smogtours-gen7ou-559199",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen7ou-559199",
    format: "gen7ou",
    playerName: "BKC",
    opponentName: "pikete",
    uploadTime: 1619980883,
    won: true,
    team: [
      {
        species: "Latias",
        moves: [],
      },
      {
        species: "Gliscor",
        moves: ["Earthquake"],
        item: "Toxic Orb",
        ability: "Poison Heal",
      },
      {
        species: "Toxapex",
        moves: ["Toxic Spikes", "Scald", "Recover"],
        item: "Black Sludge",
      },
      {
        species: "Tornadus-Therian",
        moves: ["Hurricane", "Superpower"],
      },
      {
        species: "Kommo-o",
        moves: ["Toxic", "Stealth Rock", "Drain Punch"],
        ability: "Overcoat",
        item: "Leftovers",
      },
      {
        species: "Ferrothorn",
        moves: ["Protect", "Spikes", "Leech Seed", "Power Whip"],
        item: "Leftovers",
      },
    ],
    leads: ["Kommo-o"],
  },
  {
    replayId: "smogtours-gen7ou-559233",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen7ou-559233",
    format: "gen7ou",
    playerName: "BKC",
    opponentName: "shawyu 1313",
    uploadTime: 1619982175,
    won: false,
    team: [
      {
        species: "Hoopa-Unbound",
        moves: ["Hyperspace Fury"],
      },
      {
        species: "Tornadus-Therian",
        moves: ["U-turn", "Defog"],
      },
      {
        species: "Scizor-Mega",
        moves: ["Roost", "Knock Off", "U-turn"],
        item: "Scizorite",
      },
      {
        species: "Gliscor",
        moves: ["U-turn", "Stealth Rock", "Roost", "Earthquake"],
        item: "Toxic Orb",
        ability: "Poison Heal",
      },
      {
        species: "Tapu Lele",
        moves: ["Psyshock"],
        ability: "Psychic Surge",
      },
      {
        species: "Toxapex",
        moves: ["Scald", "Recover", "Toxic", "Haze"],
        item: "Black Sludge",
      },
    ],
    leads: ["Tornadus-Therian"],
  },
];

export const SOULWIND_FALLBACK: ScoutedTeam[] = [
  {
    replayId: "smogtours-gen9ou-995238",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-995238",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "vk",
    uploadTime: 1795381059,
    won: false,
    team: [
      {
        species: "Garganacl",
        moves: [],
        item: "Leftovers",
      },
      {
        species: "Slowking-Galar",
        moves: ["Chilly Reception", "Sludge Bomb", "Future Sight"],
        teraType: "Water",
      },
      {
        species: "Dragapult",
        moves: [],
      },
      {
        species: "Corviknight",
        moves: ["Brave Bird", "U-turn", "Roost"],
        ability: "Pressure",
        item: "Rocky Helmet",
      },
      {
        species: "Iron Valiant",
        moves: ["Close Combat"],
      },
      {
        species: "Ting-Lu",
        moves: ["Ruination", "Earthquake", "Stealth Rock", "Whirlwind"],
        ability: "Vessel of Ruin",
        item: "Leftovers",
      },
    ],
    leads: ["Slowking-Galar"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-992404",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-992404",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "VertXXX",
    uploadTime: 1794700555,
    won: true,
    team: [
      {
        species: "Torkoal",
        moves: ["Lava Plume", "Clear Smog"],
        ability: "Drought",
      },
      {
        species: "Ting-Lu",
        moves: ["Ruination", "Spikes", "Earthquake"],
        ability: "Vessel of Ruin",
        item: "Rocky Helmet",
      },
      {
        species: "Slither Wing",
        moves: ["U-turn"],
        ability: "Protosynthesis",
      },
      {
        species: "Great Tusk",
        moves: ["Headlong Rush"],
        ability: "Protosynthesis",
      },
      {
        species: "Iron Moth",
        moves: ["Flamethrower"],
        teraType: "Fire",
      },
      {
        species: "Walking Wake",
        moves: [],
      },
    ],
    leads: ["Torkoal"],
    source: "post",
    tournament: "SCL VI",
  },
  {
    replayId: "smogtours-gen9ou-990013",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-990013",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "Silent Waltz",
    uploadTime: 1794151851,
    won: true,
    team: [
      {
        species: "Deoxys-Speed",
        moves: ["Psycho Boost", "Stealth Rock", "Knock Off"],
        ability: "Pressure",
        item: "Eject Pack",
      },
      {
        species: "Iron Treads",
        moves: ["Earthquake", "Ice Spinner"],
      },
      {
        species: "Moltres",
        moves: ["Roar"],
      },
      {
        species: "Samurott-Hisui",
        moves: ["Ceaseless Edge"],
      },
      {
        species: "Sinistcha",
        moves: [],
      },
      {
        species: "Zamazenta",
        moves: ["Iron Defense", "Roar", "Body Press", "Crunch"],
        ability: "Dauntless Shield",
        teraType: "Fire",
        item: "Leftovers",
      },
    ],
    leads: ["Deoxys-Speed"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-987181",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-987181",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "Metallica126",
    uploadTime: 1793546307,
    won: false,
    team: [
      {
        species: "Dragapult",
        moves: ["U-turn", "Flamethrower", "Draco Meteor"],
      },
      {
        species: "Alomomola",
        moves: ["Wish", "Flip Turn"],
        item: "Rocky Helmet",
        teraType: "Ghost",
      },
      {
        species: "Corviknight",
        moves: ["U-turn"],
        ability: "Pressure",
        item: "Leftovers",
      },
      {
        species: "Cinderace",
        moves: ["U-turn", "Will-O-Wisp"],
      },
      {
        species: "Ursaluna",
        moves: ["Fire Punch", "Facade"],
        item: "Flame Orb",
      },
      {
        species: "Dondozo",
        moves: ["Body Press", "Waterfall", "Rest"],
        item: "Leftovers",
      },
    ],
    leads: ["Cinderace"],
    source: "post",
    tournament: "SCL VI",
  },
  {
    replayId: "smogtours-gen9ou-984898",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-984898",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "stareal",
    uploadTime: 1792956953,
    won: true,
    team: [
      {
        species: "Pecharunt",
        moves: ["Malignant Chain", "Shadow Ball"],
        ability: "Poison Puppeteer",
      },
      {
        species: "Kyurem",
        moves: ["Earth Power", "Freeze-Dry"],
        ability: "Pressure",
      },
      {
        species: "Zamazenta",
        moves: ["Body Press", "Iron Defense", "Crunch", "Roar"],
        ability: "Dauntless Shield",
        item: "Leftovers",
      },
      {
        species: "Iron Treads",
        moves: ["Stealth Rock", "Rapid Spin"],
        item: "Air Balloon",
      },
      {
        species: "Darkrai",
        moves: ["Dark Pulse"],
        item: "Choice Specs",
        teraType: "Dark",
      },
      {
        species: "Moltres",
        moves: ["Will-O-Wisp", "U-turn"],
        item: "Heavy-Duty Boots",
      },
    ],
    leads: ["Moltres"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-982210",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-982210",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "Fusien",
    uploadTime: 1792359479,
    won: false,
    team: [
      {
        species: "Alomomola",
        moves: ["Flip Turn", "Protect", "Wish"],
        teraType: "Ghost",
      },
      {
        species: "Cinderace",
        moves: ["Court Change"],
      },
      {
        species: "Iron Crown",
        moves: ["Tachyon Cutter", "Psychic Noise", "Volt Switch", "Focus Blast"],
      },
      {
        species: "Ursaluna",
        moves: ["Headlong Rush", "Facade", "Swords Dance"],
        item: "Flame Orb",
      },
      {
        species: "Lokix",
        moves: ["Knock Off"],
      },
      {
        species: "Zapdos",
        moves: ["Discharge", "Roost"],
      },
    ],
    leads: ["Alomomola"],
    source: "post",
    tournament: "SCL VI",
  },
  {
    replayId: "smogtours-gen9ou-979536",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-979536",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "DCA",
    uploadTime: 1791753759,
    won: true,
    team: [
      {
        species: "Glimmora",
        moves: [],
        item: "Eject Button",
      },
      {
        species: "Gliscor",
        moves: ["Agility", "Facade", "Swords Dance", "Earthquake"],
        item: "Toxic Orb",
        ability: "Poison Heal",
      },
      {
        species: "Hatterene",
        moves: ["Draining Kiss"],
      },
      {
        species: "Zamazenta",
        moves: ["Light Screen", "Roar", "Reflect"],
        ability: "Dauntless Shield",
      },
      {
        species: "Iron Valiant",
        moves: ["Moonblast", "Focus Blast"],
        item: "Booster Energy",
        ability: "Quark Drive",
      },
      {
        species: "Manaphy",
        moves: [],
      },
    ],
    leads: ["Zamazenta"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-976721",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-976721",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "zioziotrip",
    uploadTime: 1791134285,
    won: true,
    team: [
      {
        species: "Pecharunt",
        moves: ["Malignant Chain", "Recover", "Nasty Plot", "Shadow Ball"],
        item: "Heavy-Duty Boots",
        ability: "Poison Puppeteer",
      },
      {
        species: "Zamazenta",
        moves: [],
        ability: "Dauntless Shield",
      },
      {
        species: "Iron Treads",
        moves: ["Knock Off", "Rapid Spin", "Earthquake"],
        item: "Air Balloon",
      },
      {
        species: "Kingambit",
        moves: ["Iron Head"],
        ability: "Supreme Overlord",
        item: "Leftovers",
      },
      {
        species: "Ogerpon-Wellspring",
        moves: ["Ivy Cudgel"],
      },
      {
        species: "Dragonite",
        moves: ["Dragon Dance", "Roost", "Ice Spinner", "Earthquake"],
        teraType: "Ground",
      },
    ],
    leads: ["Pecharunt"],
    source: "post",
    tournament: "SCL VI",
  },
  {
    replayId: "smogtours-gen9ou-975223",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-975223",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "clean",
    uploadTime: 1790543945,
    won: false,
    team: [
      {
        species: "Dragonite",
        moves: ["Extreme Speed", "Dragon Dance", "Roost", "Earthquake"],
      },
      {
        species: "Gliscor",
        moves: ["Swords Dance", "Facade", "Knock Off"],
        item: "Toxic Orb",
        teraType: "Normal",
        ability: "Poison Heal",
      },
      {
        species: "Slowking-Galar",
        moves: ["Psychic Noise"],
      },
      {
        species: "Gholdengo",
        moves: ["Trick"],
        item: "Choice Scarf",
      },
      {
        species: "Great Tusk",
        moves: ["Stealth Rock", "Headlong Rush"],
      },
      {
        species: "Darkrai",
        moves: ["Ice Beam"],
      },
    ],
    leads: ["Gliscor"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-973627",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-973627",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "ATTRIBUTE",
    uploadTime: 1789940092,
    won: false,
    team: [
      {
        species: "Iron Valiant",
        moves: [],
      },
      {
        species: "Iron Treads",
        moves: ["Stealth Rock"],
        item: "Booster Energy",
        ability: "Quark Drive",
      },
      {
        species: "Walking Wake",
        moves: ["Surf", "Dragon Pulse"],
        item: "Booster Energy",
        ability: "Protosynthesis",
      },
      {
        species: "Ceruledge",
        moves: ["Poltergeist", "Swords Dance", "Close Combat"],
        item: "Air Balloon",
        ability: "Weak Armor",
      },
      {
        species: "Samurott-Hisui",
        moves: ["Aqua Cutter", "Ceaseless Edge", "Taunt"],
      },
      {
        species: "Dragonite",
        moves: ["Dragon Dance", "Earthquake"],
      },
    ],
    leads: ["Samurott-Hisui"],
    source: "post",
    tournament: "SCL VI",
  },
  {
    replayId: "smogtours-gen9ou-971523",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-971523",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "Axzel",
    uploadTime: 1789334343,
    won: false,
    team: [
      {
        species: "Ribombee",
        moves: ["Sticky Web"],
      },
      {
        species: "Gholdengo",
        moves: ["Shadow Ball", "Nasty Plot"],
        item: "Shuca Berry",
      },
      {
        species: "Great Tusk",
        moves: ["Ice Spinner", "Headlong Rush", "Supercell Slam"],
        item: "Booster Energy",
        ability: "Protosynthesis",
        teraType: "Electric",
      },
      {
        species: "Iron Moth",
        moves: ["Fiery Dance"],
        item: "Booster Energy",
        ability: "Quark Drive",
      },
      {
        species: "Ogerpon-Wellspring",
        moves: ["Play Rough", "Ivy Cudgel", "Taunt"],
      },
      {
        species: "Iron Valiant",
        moves: ["Close Combat"],
        item: "Booster Energy",
        ability: "Quark Drive",
      },
    ],
    leads: ["Ribombee"],
    source: "publica",
    tournament: "Públicas",
  },
  {
    replayId: "smogtours-gen9ou-968633",
    replayUrl: "https://replay.pokemonshowdown.com/smogtours-gen9ou-968633",
    format: "gen9ou",
    playerName: "SOULWIND",
    opponentName: "sirpeanutcronch",
    uploadTime: 1788618250,
    won: true,
    team: [
      {
        species: "Raging Bolt",
        moves: ["Thunderbolt"],
        item: "Booster Energy",
        ability: "Protosynthesis",
      },
      {
        species: "Iron Moth",
        moves: ["Toxic", "Substitute", "Morning Sun", "Fiery Dance"],
        item: "Booster Energy",
        ability: "Quark Drive",
      },
      {
        species: "Ting-Lu",
        moves: ["Ruination"],
        ability: "Vessel of Ruin",
        item: "Red Card",
      },
      {
        species: "Gholdengo",
        moves: ["Make It Rain", "Focus Blast"],
      },
      {
        species: "Zamazenta",
        moves: ["Close Combat", "Crunch"],
        ability: "Dauntless Shield",
        item: "Life Orb",
        teraType: "Fighting",
      },
      {
        species: "Ogerpon-Wellspring",
        moves: ["Ivy Cudgel"],
      },
    ],
    leads: ["Ting-Lu"],
    source: "post",
    tournament: "SCL VI",
  },
];
