import { toId } from "./normalize";
import { canonicalSpeciesId, isWildcardSpecies, teamSignatureKey } from "./species";
import type { PokemonSet, ScoutedTeam } from "../types";

export type BankSource = "apa" | "rb" | "sample";

export interface BankMonInfo {
  speciesId: string;
  species: string;
  formTag?: string;
  item?: string;
  ability?: string;
  teraType?: string;
  moves: string[];
}

export interface BankTeamEntry {
  src: BankSource;
  replayBaseId: string | null;
  player: string;
  date: number;
  label: string;
  url?: string;
  key: string;
  mons: BankMonInfo[];
}

export interface InferredMon {
  item?: string;
  ability?: string;
  teraType?: string;
  moves: string[];
}

export interface TeamBankRef {
  src: BankSource;
  label: string;
  url?: string;
  player?: string;
  date?: number;
}

export interface TeamBankMatch {
  matchCount: number;
  sources: BankSource[];
  refs: TeamBankRef[];
  /** Por especie canónica (canonicalSpeciesId): solo campos que faltaban y pudieron inferirse. */
  mons: Record<string, InferredMon>;
}

export interface CompleteTeamQuery {
  key: string;
  replayId: string;
  playerName: string;
  team: PokemonSet[];
}

export interface CompleteTeamsResponse {
  matches: Record<string, TeamBankMatch>;
  stats: { apa: number; rb: number; sample: number };
}

export interface InferredTeamView {
  matchCount: number;
  sources: BankSource[];
  refs: TeamBankRef[];
  mons: Record<string, { item?: boolean; ability?: boolean; teraType?: boolean; moves: string[] }>;
}

const SOURCE_ORDER: Record<BankSource, number> = { sample: 0, apa: 1, rb: 2 };
const CONSENSUS_THRESHOLD = 0.6;

/** Ítems cuyo nombre oficial tiene guiones, apóstrofes o letras sueltas que Title Case simple no reconstruye. */
const SPECIAL_ITEMS: Record<string, string> = {
  heavydutyboots: "Heavy-Duty Boots",
  nevermeltice: "Never-Melt Ice",
  upgrade: "Up-Grade",
  kingsrock: "King's Rock",
  blackglasses: "Black Glasses",
  brightpowder: "Bright Powder",
  deepseascale: "Deep Sea Scale",
  deepseatooth: "Deep Sea Tooth",
  silverpowder: "Silver Powder",
  softsand: "Soft Sand",
  twistedspoon: "Twisted Spoon",
  wellspringmask: "Wellspring Mask",
  hearthflamemask: "Hearthflame Mask",
  cornerstonemask: "Cornerstone Mask",
  charizarditex: "Charizardite X",
  charizarditey: "Charizardite Y",
  mewtwonitex: "Mewtwonite X",
  mewtwonitey: "Mewtwonite Y",
  normaliumz: "Normalium Z",
  fightiniumz: "Fightinium Z",
  flyiniumz: "Flyinium Z",
  poisoniumz: "Poisonium Z",
  groundiumz: "Groundium Z",
  rockiumz: "Rockium Z",
  buginiumz: "Buginium Z",
  ghostiumz: "Ghostium Z",
  steeliumz: "Steelium Z",
  firiumz: "Firium Z",
  wateriumz: "Waterium Z",
  grassiumz: "Grassium Z",
  electriumz: "Electrium Z",
  psychiumz: "Psychium Z",
  iciumz: "Icium Z",
  dragoniumz: "Dragonium Z",
  darkiniumz: "Darkinium Z",
  fairiumz: "Fairium Z",
  pikaniumz: "Pikanium Z",
  pikashuniumz: "Pikashunium Z",
  aloraichiumz: "Aloraichium Z",
  eeviumz: "Eevium Z",
  snorliumz: "Snorlium Z",
  mewniumz: "Mewnium Z",
  decidiumz: "Decidium Z",
  inciniumz: "Incinium Z",
  primariumz: "Primarium Z",
  lycaniumz: "Lycanium Z",
  mimikiumz: "Mimikium Z",
  kommoniumz: "Kommonium Z",
  tapuniumz: "Tapunium Z",
  solganiumz: "Solganium Z",
  lunaliumz: "Lunalium Z",
  ultranecroziumz: "Ultranecrozium Z",
  marshadiumz: "Marshadium Z",
};

export function scoutGameKey(game: Pick<ScoutedTeam, "replayId" | "playerName">): string {
  return `${game.replayId}|${game.playerName}`;
}

/** Extrae el id base de una replay (sin host, query, extensión ni token privado `-...pw`). */
export function replayBaseId(idOrUrl: string): string | null {
  const s = (idOrUrl || "")
    .trim()
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/\.(?:json|log)$/i, "")
    .replace(/-[a-z0-9]+pw$/i, "")
    .toLowerCase();
  return s || null;
}

/** Convierte slugs del Replay Bank (ej. `heavy-duty-boots`, `formItem:diancite`, `Zmove:flyinium-z`) a nombre visible. */
export function formatItemName(raw: string, knownById?: Map<string, string>): string {
  const cleaned = (raw || "").trim().replace(/^(?:formItem|Zmove):/i, "");
  if (!cleaned) return "";
  const id = toId(cleaned);
  if (!id) return cleaned;
  const known = knownById?.get(id);
  if (known) return known;
  if (SPECIAL_ITEMS[id]) return SPECIAL_ITEMS[id];
  if (!/^[a-z0-9-]+$/.test(cleaned)) return cleaned;
  return cleaned
    .split("-")
    .filter(Boolean)
    .map((part) => (/^[xyz]$/i.test(part) ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1).toLowerCase()))
    .join(" ");
}

function registerKnownItem(item: unknown, knownById?: Map<string, string>): string | undefined {
  if (typeof item !== "string") return undefined;
  const trimmed = item.trim();
  if (!trimmed) return undefined;
  const id = toId(trimmed);
  if (knownById && id && !knownById.has(id) && !/^[a-z0-9-]+$/.test(trimmed)) {
    knownById.set(id, trimmed);
  }
  return trimmed;
}

/** Re-normaliza ítems de Replay Bank usando nombres canónicos aprendidos de APA o Sample Teams. */
export function upgradeReplayBankItems(
  entries: BankTeamEntry[],
  knownById: Map<string, string>,
): BankTeamEntry[] {
  if (knownById.size === 0 || entries.length === 0) return entries;
  return entries.map((entry) => {
    let changed = false;
    const mons = entry.mons.map((mon) => {
      if (!mon.item) return mon;
      const exact = knownById.get(toId(mon.item));
      if (!exact || exact === mon.item) return mon;
      changed = true;
      return { ...mon, item: exact };
    });
    return changed ? { ...entry, mons } : entry;
  });
}

function extractFormTag(species: string): string | undefined {
  const m = /-(mega(?:-[xy])?|primal|ultra)$/i.exec((species || "").trim());
  return m ? m[1].toLowerCase() : undefined;
}

function formsCompatible(aTag?: string, bTag?: string): boolean {
  return !aTag || !bTag || aTag === bTag;
}

function isHiddenPowerId(id: string): boolean {
  return id.startsWith("hiddenpower");
}

function isTypedHiddenPowerId(id: string): boolean {
  return id.startsWith("hiddenpower") && id !== "hiddenpower";
}

/**
 * Une movimientos de `a` y `b` tratando `"Hidden Power"` genérico como compatible
 * con `"Hidden Power <Tipo>"`. Devuelve false si hay más de 4 distintos o dos tipos de HP distintos.
 */
function movesCompatible(a: string[], b: string[]): boolean {
  const combined = new Set<string>();
  let hasGenericHp = false;
  let typedHpCount = 0;
  for (const list of [a, b]) {
    for (const mv of list) {
      const id = toId(mv);
      if (!id) continue;
      if (id === "hiddenpower") {
        hasGenericHp = true;
      } else {
        if (isTypedHiddenPowerId(id) && !combined.has(id)) typedHpCount++;
        combined.add(id);
      }
    }
  }
  if (typedHpCount > 1) return false;
  if (hasGenericHp && typedHpCount === 0) combined.add("hiddenpower");
  return combined.size <= 4;
}

function baseSpeciesId(species: string): string {
  return toId(species.replace(/-\*$/, "").split("-")[0]);
}

function cleanStrings(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const m of list) {
    if (typeof m !== "string") continue;
    const t = m.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export interface ApaReplayLike {
  id: string;
  url?: string;
  uploadtime?: number | null;
  tournament?: string | null;
  players: [string, string];
  teams: [PokemonSet[], PokemonSet[]];
}

/** Convierte filas de la tabla `replays` (ambos lados p1 y p2) al índice del superbanco. */
export function parseApaBankRows(replays: ApaReplayLike[], knownItems?: Map<string, string>): BankTeamEntry[] {
  const entries: BankTeamEntry[] = [];
  for (const r of replays) {
    const baseId = replayBaseId(r.id || r.url || "");
    const date = typeof r.uploadtime === "number" && Number.isFinite(r.uploadtime) ? r.uploadtime : 0;
    const label = r.tournament?.trim() || "APA Scouter";
    for (let side = 0; side < 2; side++) {
      const rawTeam = r.teams[side];
      if (!Array.isArray(rawTeam) || rawTeam.length !== 6) continue;
      const key = teamSignatureKey(rawTeam.map((m) => m.species));
      if (!key) continue;
      const mons: BankMonInfo[] = rawTeam.map((m) => ({
        speciesId: canonicalSpeciesId(m.species),
        species: m.species,
        formTag: extractFormTag(m.species),
        item: registerKnownItem(m.item, knownItems),
        ability: typeof m.ability === "string" && m.ability.trim() ? m.ability.trim() : undefined,
        teraType: typeof m.teraType === "string" && m.teraType.trim() ? m.teraType.trim() : undefined,
        moves: cleanStrings(m.moves),
      }));
      entries.push({
        src: "apa",
        replayBaseId: baseId,
        player: r.players[side] || "",
        date,
        label,
        url: r.url,
        key,
        mons,
      });
    }
  }
  return entries;
}

function parseReplayInfo(raw: unknown): Record<string, any> {
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
}

/** Parsea filas JSON del Sanos Replay Bank (`team1`/`info1`, `team2`/`info2`). */
export function parseReplayBankRows(rows: unknown, knownItems?: Map<string, string>): BankTeamEntry[] {
  if (!Array.isArray(rows)) return [];
  const entries: BankTeamEntry[] = [];
  for (const row of rows as Array<Record<string, any>>) {
    if (!row || typeof row !== "object") continue;
    const url = typeof row.url === "string" ? row.url : undefined;
    const baseId = replayBaseId(url || "");
    const date = typeof row.date === "number" && Number.isFinite(row.date) ? row.date : 0;
    const label = [row.threadName, row.threadRound].filter((x) => typeof x === "string" && x.trim()).join(" · ") || "Replay Bank";

    for (const [teamKey, infoKey] of [
      ["team1", "info1"],
      ["team2", "info2"],
    ] as const) {
      const rawTeam = typeof row[teamKey] === "string" ? row[teamKey] : "";
      const speciesSlugs = rawTeam
        .split(".")
        .map((x: string) => x.replace(/%/g, "").replace(/-totem$/i, "").trim())
        .filter(Boolean);
      const key = teamSignatureKey(speciesSlugs);
      if (!key) continue;

      const info = parseReplayInfo(row[infoKey]);
      const movesBySp = new Map<string, string[]>();
      if (info.moves && typeof info.moves === "object") {
        for (const [sp, list] of Object.entries(info.moves)) {
          if (!Array.isArray(list)) continue;
          const sorted = [...list]
            .filter((x) => Array.isArray(x) && typeof x[0] === "string" && x[0].trim())
            .sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0));
          const unique: string[] = [];
          for (const item of sorted) {
            const mv = String(item[0]).trim();
            if (mv && !unique.includes(mv)) unique.push(mv);
          }
          if (unique.length) movesBySp.set(canonicalSpeciesId(sp), unique);
        }
      }

      const itemsBySp = new Map<string, string>();
      if (info.items && typeof info.items === "object") {
        for (const [sp, rawItem] of Object.entries(info.items)) {
          if (typeof rawItem !== "string" || !rawItem.trim()) continue;
          const formatted = formatItemName(rawItem, knownItems);
          if (formatted) itemsBySp.set(canonicalSpeciesId(sp), formatted);
        }
      }

      const changesBySp = new Map<string, string>();
      if (info.changes && typeof info.changes === "object") {
        for (const [sp, changed] of Object.entries(info.changes)) {
          if (typeof changed !== "string") continue;
          const tag = extractFormTag(changed);
          if (tag) changesBySp.set(canonicalSpeciesId(sp), tag);
        }
      }

      let teraSpId: string | null = null;
      let teraType: string | undefined;
      if (Array.isArray(info.tera) && info.tera.length >= 2 && typeof info.tera[0] === "string" && typeof info.tera[1] === "string") {
        teraSpId = canonicalSpeciesId(info.tera[0]);
        teraType = info.tera[1].trim() || undefined;
      }

      const mons: BankMonInfo[] = speciesSlugs.map((sp) => {
        const spId = canonicalSpeciesId(sp);
        return {
          speciesId: spId,
          species: sp,
          formTag: changesBySp.get(spId) ?? extractFormTag(sp),
          item: itemsBySp.get(spId),
          teraType: teraSpId === spId ? teraType : undefined,
          moves: movesBySp.get(spId) ?? [],
        };
      });

      entries.push({
        src: "rb",
        replayBaseId: baseId,
        player: typeof info.player === "string" ? info.player.trim() : "",
        date,
        label,
        url,
        key,
        mons,
      });
    }
  }
  return entries;
}

/** Parsea equipos completos de Smogon Sample Teams (`data.pkmn.cc/teams/<format>.json`). */
export function parseSampleTeams(rows: unknown, knownItems?: Map<string, string>): BankTeamEntry[] {
  if (!Array.isArray(rows)) return [];
  const entries: BankTeamEntry[] = [];
  for (const t of rows as Array<Record<string, any>>) {
    if (!t || typeof t !== "object" || !Array.isArray(t.data)) continue;
    const rawMons = t.data.filter((s: any) => s && typeof s.species === "string" && s.species.trim());
    const key = teamSignatureKey(rawMons.map((s: any) => s.species));
    if (!key) continue;
    const author = typeof t.author === "string" ? t.author.trim() : "";
    const name = typeof t.name === "string" ? t.name.trim() : "";
    const label = name ? (author ? `${name} (${author})` : name) : author || "Sample Team";
    const mons: BankMonInfo[] = rawMons.map((s: any) => ({
      speciesId: canonicalSpeciesId(s.species),
      species: s.species.trim(),
      formTag: extractFormTag(s.species),
      item: registerKnownItem(s.item, knownItems),
      ability: typeof s.ability === "string" && s.ability.trim() ? s.ability.trim() : undefined,
      teraType: typeof s.teraType === "string" && s.teraType.trim() ? s.teraType.trim() : undefined,
      moves: cleanStrings(s.moves),
    }));
    entries.push({
      src: "sample",
      replayBaseId: null,
      player: author,
      date: 0,
      label,
      key,
      mons,
    });
  }
  return entries;
}

export function indexBankEntries(entries: BankTeamEntry[]): Map<string, BankTeamEntry[]> {
  const index = new Map<string, BankTeamEntry[]>();
  for (const entry of entries) {
    const bucket = index.get(entry.key);
    if (bucket) bucket.push(entry);
    else index.set(entry.key, [entry]);
  }
  return index;
}

function pairQueryToCandidate(queryTeam: PokemonSet[], candMons: BankMonInfo[]): Array<{ mon: PokemonSet; candMon: BankMonInfo }> | null {
  const byId = new Map<string, BankMonInfo>();
  for (const cm of candMons) byId.set(cm.speciesId, cm);
  const used = new Set<string>();
  const paired: Array<{ mon: PokemonSet; candMon: BankMonInfo }> = [];

  for (const mon of queryTeam) {
    if (isWildcardSpecies(mon.species)) continue;
    const cm = byId.get(canonicalSpeciesId(mon.species));
    if (!cm || used.has(cm.speciesId)) return null;
    used.add(cm.speciesId);
    paired.push({ mon, candMon: cm });
  }

  for (const mon of queryTeam) {
    if (!isWildcardSpecies(mon.species)) continue;
    const base = baseSpeciesId(mon.species);
    const cm = candMons.find((c) => !used.has(c.speciesId) && baseSpeciesId(c.species) === base);
    if (!cm) return null;
    used.add(cm.speciesId);
    paired.push({ mon, candMon: cm });
  }

  return paired.length === queryTeam.length ? paired : null;
}

function isCandidateConsistent(pairs: Array<{ mon: PokemonSet; candMon: BankMonInfo }>): boolean {
  for (const { mon, candMon } of pairs) {
    if (mon.item && candMon.item && toId(mon.item) !== toId(candMon.item)) return false;
    if (mon.ability && candMon.ability && toId(mon.ability) !== toId(candMon.ability)) return false;
    if (mon.teraType && candMon.teraType && toId(mon.teraType) !== toId(candMon.teraType)) return false;
    if (!formsCompatible(extractFormTag(mon.species), candMon.formTag)) return false;
    if (!movesCompatible(mon.moves, candMon.moves)) return false;
  }
  return true;
}

function pickConsensusValue(
  items: Array<{ value: string | undefined; weight: number }>,
): string | undefined {
  const totals = new Map<string, { display: string; weight: number }>();
  let totalWeight = 0;
  for (const { value, weight } of items) {
    if (!value) continue;
    const id = toId(value);
    if (!id) continue;
    totalWeight += weight;
    const cur = totals.get(id);
    if (cur) cur.weight += weight;
    else totals.set(id, { display: value, weight });
  }
  if (totalWeight === 0) return undefined;
  const best = [...totals.values()].sort((a, b) => b.weight - a.weight || a.display.localeCompare(b.display))[0];
  return best && best.weight / totalWeight >= CONSENSUS_THRESHOLD ? best.display : undefined;
}

function pickConsensusMoves(
  confirmedMoves: string[],
  candidates: Array<{ moves: string[]; weight: number }>,
): string[] {
  const slotsLeft = 4 - confirmedMoves.length;
  if (slotsLeft <= 0) return [];
  const confirmedIds = new Set(confirmedMoves.map(toId));
  const hasAnyConfirmedHp = [...confirmedIds].some(isHiddenPowerId);

  const normalMoves = new Map<string, { display: string; weight: number }>();
  let genericHpWeight = 0;
  const typedHp = new Map<string, { display: string; weight: number }>();

  for (const { moves, weight } of candidates) {
    const seenInCand = new Set<string>();
    for (const mv of moves) {
      const id = toId(mv);
      if (!id || seenInCand.has(id)) continue;
      seenInCand.add(id);
      if (confirmedIds.has(id)) continue;
      if (isHiddenPowerId(id)) {
        if (hasAnyConfirmedHp) continue;
        if (id === "hiddenpower") {
          genericHpWeight += weight;
        } else {
          const cur = typedHp.get(id);
          if (cur) cur.weight += weight;
          else typedHp.set(id, { display: mv, weight });
        }
        continue;
      }
      const cur = normalMoves.get(id);
      if (cur) cur.weight += weight;
      else normalMoves.set(id, { display: mv, weight });
    }
  }

  const ranked = [...normalMoves.values()];
  if (!hasAnyConfirmedHp) {
    if (typedHp.size > 0) {
      const bestHp = [...typedHp.values()].sort((a, b) => b.weight - a.weight || a.display.localeCompare(b.display))[0];
      ranked.push({ display: bestHp.display, weight: bestHp.weight + genericHpWeight });
    } else if (genericHpWeight > 0) {
      ranked.push({ display: "Hidden Power", weight: genericHpWeight });
    }
  }

  return ranked
    .sort((a, b) => b.weight - a.weight || a.display.localeCompare(b.display))
    .slice(0, slotsLeft)
    .map((m) => m.display);
}

/** Busca coincidencias 6/6 consistentes contra el índice del superbanco e infiere campos faltantes. */
export function matchTeamAgainstBank(
  query: CompleteTeamQuery,
  index: Map<string, BankTeamEntry[]>,
  allEntries?: BankTeamEntry[],
): TeamBankMatch | null {
  if (query.team.length !== 6) return null;
  const queryBaseId = replayBaseId(query.replayId);
  const hasWildcard = query.team.some((m) => isWildcardSpecies(m.species));

  let rawCandidates: BankTeamEntry[];
  if (!hasWildcard) {
    const key = teamSignatureKey(query.team.map((m) => m.species));
    if (!key) return null;
    rawCandidates = index.get(key) ?? [];
  } else {
    if (!allEntries) return null;
    const fixedIds = query.team.filter((m) => !isWildcardSpecies(m.species)).map((m) => canonicalSpeciesId(m.species));
    if (new Set(fixedIds).size !== fixedIds.length) return null;
    rawCandidates = allEntries.filter((entry) => {
      const candIds = new Set(entry.mons.map((m) => m.speciesId));
      return fixedIds.every((id) => candIds.has(id)) && pairQueryToCandidate(query.team, entry.mons) !== null;
    });
  }

  if (rawCandidates.length === 0) return null;

  // Excluir self-match y deduplicar replays presentes tanto en APA como en Replay Bank (prefiriendo APA).
  const dedupedByReplay = new Map<string, BankTeamEntry>();
  const nonReplayCandidates: BankTeamEntry[] = [];
  for (const cand of rawCandidates) {
    if (cand.replayBaseId && queryBaseId && cand.replayBaseId === queryBaseId) continue;
    if (!cand.replayBaseId) {
      nonReplayCandidates.push(cand);
      continue;
    }
    const dedupKey = `${cand.replayBaseId}|${toId(cand.player)}`;
    const existing = dedupedByReplay.get(dedupKey);
    if (!existing || (existing.src !== "apa" && cand.src === "apa")) {
      dedupedByReplay.set(dedupKey, cand);
    }
  }

  const candidates = [...dedupedByReplay.values(), ...nonReplayCandidates];
  const consistent: Array<{ entry: BankTeamEntry; pairs: Array<{ mon: PokemonSet; candMon: BankMonInfo }>; weight: number }> = [];
  const queryPlayerId = toId(query.playerName);

  for (const entry of candidates) {
    const pairs = pairQueryToCandidate(query.team, entry.mons);
    if (!pairs || !isCandidateConsistent(pairs)) continue;
    const samePlayer = queryPlayerId && toId(entry.player) === queryPlayerId;
    const weight = samePlayer ? 3 : entry.src === "sample" ? 2 : entry.src === "apa" ? 1.5 : 1;
    consistent.push({ entry, pairs, weight });
  }

  if (consistent.length === 0) return null;

  const mons: Record<string, InferredMon> = {};
  let inferredAny = false;

  for (const mon of query.team) {
    const spId = canonicalSpeciesId(mon.species);
    const matchedCands = consistent.map((c) => ({
      weight: c.weight,
      candMon: c.pairs.find((p) => p.mon === mon)!.candMon,
    }));

    const item = !mon.item
      ? pickConsensusValue(matchedCands.map((c) => ({ value: c.candMon.item, weight: c.weight })))
      : undefined;
    const ability = !mon.ability
      ? pickConsensusValue(matchedCands.map((c) => ({ value: c.candMon.ability, weight: c.weight })))
      : undefined;
    const teraType = !mon.teraType
      ? pickConsensusValue(matchedCands.map((c) => ({ value: c.candMon.teraType, weight: c.weight })))
      : undefined;
    const moves = pickConsensusMoves(
      mon.moves,
      matchedCands.map((c) => ({ moves: c.candMon.moves, weight: c.weight })),
    );

    if (item || ability || teraType || moves.length > 0) {
      inferredAny = true;
      mons[spId] = {
        ...(item ? { item } : {}),
        ...(ability ? { ability } : {}),
        ...(teraType ? { teraType } : {}),
        moves,
      };
    }
  }

  if (!inferredAny) return null;

  const sources = [...new Set(consistent.map((c) => c.entry.src))].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);
  const sortedRefs = [...consistent].sort((a, b) => {
    const aSelf = queryPlayerId && toId(a.entry.player) === queryPlayerId ? 0 : 1;
    const bSelf = queryPlayerId && toId(b.entry.player) === queryPlayerId ? 0 : 1;
    return aSelf - bSelf || SOURCE_ORDER[a.entry.src] - SOURCE_ORDER[b.entry.src] || b.entry.date - a.entry.date;
  });

  const refs: TeamBankRef[] = [];
  const seenRef = new Set<string>();
  for (const { entry } of sortedRefs) {
    const rk = entry.url || `${entry.src}:${entry.label}:${entry.player}`;
    if (seenRef.has(rk)) continue;
    seenRef.add(rk);
    refs.push({
      src: entry.src,
      label: entry.label,
      ...(entry.url ? { url: entry.url } : {}),
      ...(entry.player ? { player: entry.player } : {}),
      ...(entry.date ? { date: entry.date } : {}),
    });
    if (refs.length >= 3) break;
  }

  return {
    matchCount: consistent.length,
    sources,
    refs,
    mons,
  };
}

function appendCompatibleMoves(existing: string[], additions: string[]): { nextMoves: string[]; added: string[] } {
  const nextMoves = [...existing];
  const added: string[] = [];
  const existingIds = new Set(existing.map(toId));
  let hasHp = [...existingIds].some(isHiddenPowerId);

  for (const mv of additions) {
    if (nextMoves.length >= 4) break;
    const id = toId(mv);
    if (!id || existingIds.has(id)) continue;
    if (isHiddenPowerId(id)) {
      if (hasHp) continue;
      hasHp = true;
    }
    existingIds.add(id);
    nextMoves.push(mv);
    added.push(mv);
  }
  return { nextMoves, added };
}

/** Aplica los datos inferidos del superbanco a una partida individual sin sobrescribir nada confirmado. */
export function applyBankToGame(game: ScoutedTeam, match: TeamBankMatch | undefined): ScoutedTeam {
  if (!match) return game;
  let changed = false;
  const nextTeam = game.team.map((mon) => {
    const inf = match.mons[canonicalSpeciesId(mon.species)];
    if (!inf) return mon;
    const item = mon.item ?? inf.item;
    const ability = mon.ability ?? inf.ability;
    const teraType = mon.teraType ?? inf.teraType;
    const { nextMoves, added } = appendCompatibleMoves(mon.moves, inf.moves);
    if (item === mon.item && ability === mon.ability && teraType === mon.teraType && added.length === 0) {
      return mon;
    }
    changed = true;
    return {
      ...mon,
      ...(item ? { item } : {}),
      ...(ability ? { ability } : {}),
      ...(teraType ? { teraType } : {}),
      moves: nextMoves,
    };
  });
  return changed ? { ...game, team: nextTeam } : game;
}

/**
 * Combina lo 100% confirmado de un equipo agrupado (`confirmedTeam`) con el superbanco,
 * marcando exactamente qué campos y movimientos vinieron del banco para mostrarlos diferenciados.
 */
export function resolveGroupTeam(
  confirmedTeam: ScoutedTeam,
  groupGames: ScoutedTeam[],
  matches: Record<string, TeamBankMatch>,
  enabled: boolean,
): { team: ScoutedTeam; inferred?: InferredTeamView } {
  if (!enabled) return { team: confirmedTeam };
  const groupMatches = groupGames.map((g) => matches[scoutGameKey(g)]).filter((m): m is TeamBankMatch => Boolean(m));
  if (groupMatches.length === 0) return { team: confirmedTeam };

  const inferredMons: InferredTeamView["mons"] = {};
  let anyInferred = false;

  const nextTeam = confirmedTeam.team.map((mon) => {
    const spId = canonicalSpeciesId(mon.species);
    const matchingEntries = groupMatches
      .map((m) => ({ match: m, inf: m.mons[spId] }))
      .filter((x): x is { match: TeamBankMatch; inf: InferredMon } => Boolean(x.inf));
    if (matchingEntries.length === 0) return mon;

    // Verificar consistencia contra todo lo confirmado del equipo fusionado.
    const consistentEntries = matchingEntries.filter(({ inf }) => {
      if (mon.item && inf.item && toId(mon.item) !== toId(inf.item)) return false;
      if (mon.ability && inf.ability && toId(mon.ability) !== toId(inf.ability)) return false;
      if (mon.teraType && inf.teraType && toId(mon.teraType) !== toId(inf.teraType)) return false;
      return movesCompatible(mon.moves, inf.moves);
    });
    if (consistentEntries.length === 0) return mon;

    const item = !mon.item
      ? pickConsensusValue(consistentEntries.map((c) => ({ value: c.inf.item, weight: c.match.matchCount })))
      : undefined;
    const ability = !mon.ability
      ? pickConsensusValue(consistentEntries.map((c) => ({ value: c.inf.ability, weight: c.match.matchCount })))
      : undefined;
    const teraType = !mon.teraType
      ? pickConsensusValue(consistentEntries.map((c) => ({ value: c.inf.teraType, weight: c.match.matchCount })))
      : undefined;
    const rawMoves = pickConsensusMoves(
      mon.moves,
      consistentEntries.map((c) => ({ moves: c.inf.moves, weight: c.match.matchCount })),
    );
    const { nextMoves, added } = appendCompatibleMoves(mon.moves, rawMoves);

    if (!item && !ability && !teraType && added.length === 0) return mon;
    anyInferred = true;
    inferredMons[spId] = {
      ...(item ? { item: true } : {}),
      ...(ability ? { ability: true } : {}),
      ...(teraType ? { teraType: true } : {}),
      moves: added,
    };

    return {
      ...mon,
      ...(item ? { item } : {}),
      ...(ability ? { ability } : {}),
      ...(teraType ? { teraType } : {}),
      moves: nextMoves,
    };
  });

  if (!anyInferred) return { team: confirmedTeam };

  const sources = [...new Set(groupMatches.flatMap((m) => m.sources))].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);
  const refs: TeamBankRef[] = [];
  const seenRef = new Set<string>();
  for (const m of groupMatches) {
    for (const ref of m.refs) {
      const rk = ref.url || `${ref.src}:${ref.label}:${ref.player ?? ""}`;
      if (seenRef.has(rk)) continue;
      seenRef.add(rk);
      refs.push(ref);
      if (refs.length >= 3) break;
    }
    if (refs.length >= 3) break;
  }

  return {
    team: { ...confirmedTeam, team: nextTeam },
    inferred: {
      matchCount: Math.max(...groupMatches.map((m) => m.matchCount)),
      sources,
      refs,
      mons: inferredMons,
    },
  };
}
