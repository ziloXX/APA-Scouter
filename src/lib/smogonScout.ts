import { parseReplayLog } from "./parser";
import { toId } from "./normalize";
import {
  dbApi,
  computeDateGaps,
  toStoredReplay,
  storedToScoutedTeam,
  today,
  addDays,
  type DateRange,
  type StoredReplayWire,
} from "./scoutCache";
import type { PokemonSet, ScoutedTeam, SmogonScoutParams } from "../types";

export interface SmogonLogEntry {
  text: string;
  kind: "phase" | "info" | "warn";
}

type Log = (entry: SmogonLogEntry) => void;

interface SearchHit {
  title: string;
  postUrl: string;
  threadId: number | null;
  postId: number | null;
  author: string;
  date: string;
  snippet: string;
}

interface ThreadPost {
  author: string;
  postId: number | null;
  page: number;
  text: string;
  replayLinks: string[];
}

async function api<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/smogon${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Error en ${path}`);
  return data as T;
}

interface ReplayJson {
  id: string;
  format: string;
  players?: string[];
  log: string;
  uploadtime?: number;
}

async function fetchReplayBySlug(slug: string, onFailure: () => void): Promise<ReplayJson | null> {
  try {
    const res = await fetch(`/showdown-replays/${slug}.json`);
    if (!res.ok) throw new Error(`Showdown respondió HTTP ${res.status}`);
    return (await res.json()) as ReplayJson | null;
  } catch {
    onFailure();
    return null;
  }
}

/** Extrae el slug de replay de una URL (conserva el hash de contraseña de las privadas) */
function slugFromUrl(url: string): string | null {
  const m = url.match(/replay\.pokemonshowdown\.com\/([A-Za-z0-9][A-Za-z0-9-]*)/);
  return m ? m[1] : null;
}

/** ¿El slug pertenece a la tier buscada? ("smogtours-gen3lc-942184" o "gen3lc-259...-hash") */
function slugMatchesFormat(slug: string, format: string): boolean {
  return new RegExp(`(?:^|-)${format}-\\d`).test(slug);
}

/** Apodos de cada generación tal como se usan en el foro ("ADV" = gen3, etc.) */
const GEN_ALIASES: Record<string, string[]> = {
  gen1: ["rby"],
  gen2: ["gsc"],
  gen3: ["adv"],
  gen4: ["dpp", "dp"],
  gen5: ["bw", "bw2"],
  gen6: ["oras", "xy"],
  gen7: ["sm", "usum", "usm"],
  gen8: ["ss", "swsh"],
  gen9: ["sv"],
};

/** IDs normalizados que identifican a la tier: gen3lc -> ["gen3lc", "advlc"] */
function tierAliases(format: string): string[] {
  const m = format.match(/^(gen\d+)([a-z0-9]+)$/);
  if (!m) return [format];
  const [, gen, tier] = m;
  return [format, ...(GEN_ALIASES[gen] ?? []).map((a) => a + tier)];
}

/** ¿El prefijo de un pairing ("ADV LC:") nombra una tier? */
const TIER_PREFIX_RE = /^(rby|gsc|adv|dpp|dp|bw|xy|oras|sm|usum|usm|ss|swsh|sv|gen\d)/;

/**
 * Nombre de la serie/torneo a partir del título del thread, cortando la etapa
 * tenga el formato que tenga: "LCPL XV - Week One" -> "LCPL XV",
 * "ADPL 8 Week 8" -> "ADPL 8", "DPP Cup XII - Round 2" -> "DPP Cup XII".
 */
function seriesOf(title: string): string {
  const clean = title.trim();
  const m = clean.match(
    /^(.*?)\s*(?:[-–—:]\s*)?(?:week|round|semifinal|quarterfinal|final|playoff|qualifier|tiebreak)\w*\b/i
  );
  if (m && m[1].trim().length >= 3) {
    return m[1].trim().replace(/\s*[-–—:]\s*$/, "");
  }
  const idx = clean.lastIndexOf(" - ");
  return idx > 0 ? clean.slice(0, idx).trim() : clean;
}

/**
 * Extrae todas las líneas de pairing "X vs Y" de un texto. En torneos multi-tier
 * el pairing lleva prefijo de tier ("ADV LC: X vs Y"): si el prefijo nombra una
 * tier distinta a la buscada, esa línea se ignora.
 */
function extractPairings(
  text: string,
  tierIds: string[]
): Array<{ left: string; right: string }> {
  const out: Array<{ left: string; right: string }> = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length > 120) continue;
    const m = line.match(/^(?:([^:]{1,25}):\s*)?(.*?)\s+vs\.?\s+(.*)$/i);
    if (!m) continue;
    const [, prefix, rawLeft, rawRight] = m;
    if (prefix) {
      const pid = toId(prefix);
      // Prefijo que nombra una tier ("ADV LC", "SV OU"...): debe ser LA tier buscada
      if (TIER_PREFIX_RE.test(pid) && !tierIds.includes(pid)) continue;
    }
    const clean = (s: string) => s.replace(/[*_~[\]()]/g, "").trim();
    out.push({ left: clean(rawLeft), right: clean(rawRight) });
  }
  return out;
}


interface FoundReplay {
  replay: ReplayJson;
  source: ScoutedTeam["source"];
  /** true si sabemos que el rival scouteado GANÓ esta replay (post propio de victoria) */
  posterIsWinner: boolean;
  /** Serie/torneo del que salió ("Públicas" para la API de Showdown) */
  tournament: string;
}

const DEFAULT_FROM = "2007-01-01";

/** Ejecuta fn sobre items con un tope de concurrencia */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

/**
 * Smogon Scouter: obtiene replays (incluso privadas) desde los posts del usuario en
 * el foro, reconstruye torneos para encontrar sus derrotas, junta sus alts y
 * termina barriendo la API pública de Showdown y el archivo de la base de datos.
 * Usa la DB como caché incremental: solo scoutea los rangos de fechas no cubiertos
 * (los últimos 14 días siempre se re-scoutean).
 */
export async function scoutSmogon(
  params: SmogonScoutParams,
  log: Log,
  signal: { cancelled: boolean },
  /** Si hay equipos en caché, se entregan al instante por acá mientras el resto sigue en segundo plano */
  onPartial?: (teams: ScoutedTeam[]) => void
): Promise<ScoutedTeam[]> {
  const { smogonUser, format } = params;
  const smogonId = toId(smogonUser);
  const tierIds = tierAliases(format);
  const altIds = new Set<string>(params.alts.map(toId).filter(Boolean));
  altIds.add(smogonId); // su nombre de Smogon suele ser también su main de Showdown
  const knownNames = new Map<string, string>(); // id -> nombre visible
  /** Alts inferidas en ESTE scout + de qué alt salió cada inferencia (para purgas en cadena) */
  const inferredAlts = new Set<string>();
  const altOrigin = new Map<string, string | null>();
  /** Todos los participantes (nombres de Smogon) vistos en pairings de torneos escaneados */
  const tournamentParticipants = new Set<string>();
  const addAlt = (name: string, origin: string | null = null) => {
    const id = toId(name);
    if (id && !altIds.has(id)) {
      altIds.add(id);
      inferredAlts.add(id);
      altOrigin.set(id, origin);
      log({ text: `Alt detectada: ${name}`, kind: "info" });
    }
    if (id && !knownNames.has(id)) knownNames.set(id, name);
  };
  for (const a of [smogonUser, ...params.alts]) knownNames.set(toId(a), a);

  const foundReplays = new Map<string, FoundReplay>(); // por id de replay
  /** Alguna búsqueda/lectura falló: el scout quedó incompleto y NO debe marcar cobertura */
  let scanIncomplete = false;
  const replayFailed = () => { scanIncomplete = true; };

  const requestedRange: DateRange = {
    from: params.from || DEFAULT_FROM,
    to: params.to || today(),
  };
  const fromTs = Date.parse(requestedRange.from) / 1000;
  const toTs = Date.parse(requestedRange.to) / 1000 + 86400;
  const inRange = (uploadTime: number | undefined) =>
    uploadTime === undefined || (uploadTime >= fromTs && uploadTime <= toTs);

  // ---------- FASE 0: caché de la base de datos ----------
  log({ text: "Consultando la base de datos…", kind: "phase" });
  let cachedTeams: ScoutedTeam[] = [];
  const cachedIds = new Set<string>();
  let gaps: DateRange[] = [requestedRange];
  let dbAvailable = true;
  try {
    const cache = await dbApi<{
      alts: Array<{ alt_id: string; alt_name: string }>;
      coverage: DateRange[];
      scoutReplays: any[];
    }>("/scout-cache", { smogonId, format });

    const cachedAltIds = new Set(cache.alts.map((a) => a.alt_id));
    for (const a of cache.alts) {
      altIds.add(a.alt_id);
      if (!knownNames.has(a.alt_id)) knownNames.set(a.alt_id, a.alt_name);
    }
    if (cache.alts.length > 0) {
      log({ text: `${cache.alts.length} alts conocidas de scouts anteriores`, kind: "info" });
    }

    for (const row of cache.scoutReplays) {
      const team = storedToScoutedTeam(row, format);
      if (team && inRange(team.uploadTime)) {
        cachedTeams.push(team);
        cachedIds.add(team.replayId);
      }
    }
    gaps = computeDateGaps(requestedRange, cache.coverage);
    if (cachedTeams.length > 0) {
      log({ text: `${cachedTeams.length} equipos recuperados del caché`, kind: "info" });
    }

    // Alts nuevas aportadas a mano => la cobertura guardada ya no vale: con ellas
    // la reconstrucción puede encontrar torneos/pairings que antes eran invisibles
    const altsNuevas = params.alts.map(toId).filter((id) => id && !cachedAltIds.has(id));
    if (altsNuevas.length > 0 && cache.coverage.length > 0) {
      gaps = [requestedRange];
      log({ text: "Alts nuevas: re-scouteando todo el período", kind: "info" });
    } else if (cache.coverage.length > 0 && cache.scoutReplays.length === 0) {
      // Cobertura guardada pero sin un solo equipo: el scout que la escribió
      // falló a medias. No confiar en ella (si no, queda en 0 para siempre).
      gaps = [requestedRange];
      log({ text: "Caché vacío pero marcado como completo: re-scouteando", kind: "info" });
    }
  } catch {
    dbAvailable = false;
    log({ text: "Base de datos no disponible: scouting completo sin caché", kind: "warn" });
  }

  // "Re-scoutear todo": ignora cobertura y equipos guardados (las alts sembradas
  // se conservan) — para refrescar un scout que se sospecha incompleto
  if (params.fullRescan) {
    cachedTeams = [];
    cachedIds.clear();
    gaps = [requestedRange];
    log({ text: "Re-scouting completo: ignorando lo guardado", kind: "info" });
  }

  // Si ya hay equipos cacheados, mostrarlos YA: el resto corre en segundo plano
  if (cachedTeams.length > 0 && onPartial && !signal.cancelled) {
    onPartial([...cachedTeams].sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0)));
  }

  const replayCache = new Map<string, ReplayJson | null>();
  const cachedFetch = async (slug: string): Promise<ReplayJson | null> => {
    if (!replayCache.has(slug)) replayCache.set(slug, await fetchReplayBySlug(slug, replayFailed));
    return replayCache.get(slug) ?? null;
  };
  /** Baja al caché todos los slugs en paralelo (tope 10), en vez de uno por vez */
  const prefetch = async (slugs: Iterable<string>) => {
    const pending = [...new Set(slugs)].filter((s) => !replayCache.has(s));
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(10, pending.length) }, async () => {
        while (i < pending.length) {
          const slug = pending[i++];
          if (signal.cancelled) return;
          replayCache.set(slug, await fetchReplayBySlug(slug, replayFailed));
        }
      })
    );
  };

  const userPosts: Array<{ hit: SearchHit; text: string; replayLinks: string[] }> = [];

  if (gaps.length > 0) {
    // Las búsquedas de menciones (fase 3.5) arrancan YA, en paralelo con la fase 1:
    // el pool de cuentas las reparte y se consumen más adelante
    const mentionNames = [smogonUser, ...params.alts];
    const mentionHitsPromise = (async () => {
      const out: SearchHit[] = [];
      for (const gap of gaps) {
        for (const name of mentionNames) {
          if (signal.cancelled) return out;
          try {
            // Los pairings se postean AL INICIO de la ronda, que puede ser previo
            // al rango pedido: buscamos desde 30 días antes (las replays igual se
            // filtran por el rango al procesarlas)
            const { hits } = await api<{ hits: SearchHit[] }>("/search-posts", {
              keywords: `"${name}"`,
              newerThan: gap.from !== DEFAULT_FROM ? addDays(gap.from, -30) : undefined,
              olderThan: gap.to !== today() ? gap.to : undefined,
            });
            out.push(...hits);
          } catch {
            scanIncomplete = true;
            log({ text: "La búsqueda de menciones tuvo problemas", kind: "warn" });
          }
        }
      }
      return out;
    })();

    // ---------- FASE 1: posts del propio usuario en Smogon (solo rangos faltantes) ----------
    log({ text: `Buscando posts de ${smogonUser} en Smogon…`, kind: "phase" });
    const gapHits: SearchHit[] = [];
    for (const gap of gaps) {
      if (signal.cancelled) return [];
      const { hits } = await api<{ hits: SearchHit[] }>("/search-posts", {
        keywords: format,
        users: smogonUser,
        newerThan: gap.from !== DEFAULT_FROM ? gap.from : undefined,
        olderThan: gap.to !== today() ? gap.to : undefined,
      });
      gapHits.push(...hits);
    }
    await mapLimit(gapHits, 5, async (hit) => {
      if (signal.cancelled) return;
      try {
        const post = await api<{ text: string; replayLinks: string[] }>("/post", {
          url: hit.postUrl,
        });
        userPosts.push({ hit, ...post });
      } catch {
        scanIncomplete = true;
        log({ text: "No se pudo leer un post", kind: "warn" });
      }
    });
    if (signal.cancelled) return [];
    log({ text: `${userPosts.length} posts encontrados`, kind: "info" });

    const ownSlugs = new Map<string, string>(); // slug -> torneo
    for (const post of userPosts) {
      for (const url of post.replayLinks) {
        const slug = slugFromUrl(url);
        if (slug && slugMatchesFormat(slug, format) && !ownSlugs.has(slug)) {
          ownSlugs.set(slug, seriesOf(post.hit.title));
        }
      }
    }

    await prefetch(ownSlugs.keys());
    for (const [slug, tournament] of ownSlugs) {
      if (signal.cancelled) return [];
      const replay = await cachedFetch(slug);
      if (replay?.log && !cachedIds.has(replay.id) && inRange(replay.uploadtime)) {
        foundReplays.set(replay.id, { replay, source: "post", posterIsWinner: true, tournament });
      }
    }

    // ---------- FASE 2: detección de alts por conteo de victorias ----------
    // El usuario postea sus victorias ("won ggs" + Bo3): dentro de cada post,
    // quien ganó la MAYORÍA de las replays es él. La mayoría se evalúa POR POST
    // para que los recaps con replays de partidas ajenas no inventen alts.
    log({ text: "Analizando ganadores para detectar alts…", kind: "phase" });
    for (const post of userPosts) {
      const winners = new Map<string, { name: string; wins: number }>();
      let total = 0;
      for (const url of post.replayLinks) {
        const slug = slugFromUrl(url);
        if (!slug || !slugMatchesFormat(slug, format)) continue;
        const replay = replayCache.get(slug);
        if (!replay?.log) continue;
        const parsed = parseReplayLog(replay.log);
        if (!parsed.winner) continue;
        total++;
        const id = toId(parsed.winner);
        const entry = winners.get(id) ?? { name: parsed.winner, wins: 0 };
        entry.wins++;
        winners.set(id, entry);
      }
      if (total === 0) continue;
      const top = [...winners.values()].sort((a, b) => b.wins - a.wins)[0];
      if (top.wins > total - top.wins) addAlt(top.name); // mayoría estricta
    }

    // ---------- FASE 3: reconstrucción de torneos (sus derrotas) ----------
    log({ text: "Reconstruyendo torneos para encontrar derrotas…", kind: "phase" });
    const coveredThreads = new Set(userPosts.map((p) => p.hit.threadId).filter(Boolean));
    const series = [...new Set(userPosts.map((p) => seriesOf(p.hit.title)))];

    /**
     * Escanea un thread: junta TODOS los pairings donde aparece el usuario (los torneos
     * tipo "Playoffs" llevan varias rondas en un mismo thread) y revisa los posts de
     * cada rival en busca de replays donde nuestro scouteado perdió.
     */
    const scanThread = async (threadId: number, threadTitle: string, serie: string) => {
      // Posts ya cacheados de scouts anteriores: solo bajamos desde la última
      // página conocida (que se relee por si sumó posts nuevos)
      let cachedPosts: ThreadPost[] = [];
      let fromPage = 1;
      if (dbAvailable) {
        try {
          const tc = await dbApi<{ posts: any[]; lastPage: number }>("/thread-posts/get", {
            threadId,
          });
          if (tc.lastPage > 0) {
            fromPage = tc.lastPage;
            cachedPosts = tc.posts
              .filter((p) => Number(p.page) < tc.lastPage)
              .map((p) => ({
                author: p.author,
                postId: Number(p.post_id),
                page: Number(p.page),
                text: p.text,
                replayLinks: JSON.parse(p.links) as string[],
              }));
          }
        } catch {
          // sin caché de thread: lectura completa
        }
      }

      let fresh: { title: string; posts: ThreadPost[]; lastPage?: number };
      try {
        fresh = await api("/thread", { threadId, fromPage });
      } catch {
        scanIncomplete = true; // thread no leído: el período no queda cubierto
        return;
      }
      const thread = { posts: [...cachedPosts, ...fresh.posts] };
      if (fresh.lastPage && fresh.lastPage > Math.max(fromPage, ...fresh.posts.map((p) => p.page))) {
        scanIncomplete = true; // The server's page cap stopped before the end of this thread.
      }

      if (dbAvailable && fresh.posts.length > 0) {
        dbApi("/thread-posts/add", {
          threadId,
          posts: fresh.posts
            .filter((p) => p.postId)
            .map((p) => ({
              post_id: p.postId,
              page: p.page,
              author: p.author,
              text: p.text,
              links: JSON.stringify(p.replayLinks),
            })),
        }).catch(() => {});
      }

      // 0) bajar en paralelo todas las replays de la tier que haya en el thread
      const threadSlugs: string[] = [];
      for (const post of thread.posts) {
        for (const url of post.replayLinks) {
          const slug = slugFromUrl(url);
          if (slug && slugMatchesFormat(slug, format)) threadSlugs.push(slug);
        }
      }
      await prefetch(threadSlugs);

      // 1) pairings del thread: nuestros rivales + TODOS los participantes del torneo
      // (los participantes juegan bajo su nombre de Smogon: si un "perdedor
      // desconocido" figura en los pairings, es otro jugador, NO una alt nuestra)
      const opponents = new Map<string, string>(); // id -> nombre
      const participantIds = new Set<string>();
      for (const post of thread.posts) {
        const pairings = extractPairings(post.text, tierIds);
        for (const { left, right } of pairings) {
          participantIds.add(toId(left));
          participantIds.add(toId(right));
          tournamentParticipants.add(toId(left));
          tournamentParticipants.add(toId(right));
          if (altIds.has(toId(left)) && !altIds.has(toId(right)))
            opponents.set(toId(right), right);
          if (altIds.has(toId(right)) && !altIds.has(toId(left)))
            opponents.set(toId(left), left);
        }
      }
      if (opponents.size > 0) {
        log({
          text: `${threadTitle}: jugó contra ${[...opponents.values()].join(", ")}`,
          kind: "info",
        });
      }

      // 2) recorrido cronológico "cortado" por rondas: cada post de pairings que
      // involucra al usuario define a sus rivales ACTUALES; solo los posts de
      // ESOS rivales (hasta el próximo pairing) pueden aportar sus derrotas.
      // En POOLS (round-robin) un mismo rival aparece en varias líneas del
      // pairing porque juega contra varios: ahí la inferencia de alts es
      // insegura (su victoria posteada puede ser contra otro) y se desactiva.
      let currentOpps = new Map<string, { name: string; safe: boolean; viaAlt: string }>();
      for (const post of thread.posts) {
        const pairings = extractPairings(post.text, tierIds);
        if (pairings.some((p) => altIds.has(toId(p.left)) || altIds.has(toId(p.right)))) {
          currentOpps = new Map();
          const appearances = new Map<string, number>();
          for (const { left, right } of pairings) {
            appearances.set(toId(left), (appearances.get(toId(left)) ?? 0) + 1);
            appearances.set(toId(right), (appearances.get(toId(right)) ?? 0) + 1);
          }
          for (const { left, right } of pairings) {
            const l = toId(left);
            const r = toId(right);
            if (altIds.has(l) && !altIds.has(r)) {
              currentOpps.set(r, { name: right, safe: (appearances.get(r) ?? 0) <= 1, viaAlt: l });
            } else if (altIds.has(r) && !altIds.has(l)) {
              currentOpps.set(l, { name: left, safe: (appearances.get(l) ?? 0) <= 1, viaAlt: r });
            }
          }
        }
        const opp = currentOpps.get(toId(post.author));
        if (!opp) continue;
        const oppName = opp.name;

        // Derrotas de jugadores desconocidos dentro de ESTE post
        const unknownLosses: Array<{ replay: ReplayJson; loserName: string; loserId: string }> =
          [];
        for (const url of post.replayLinks) {
          const slug = slugFromUrl(url);
          if (!slug || !slugMatchesFormat(slug, format)) continue;
          const replay = await cachedFetch(slug);
          if (!replay?.log || foundReplays.has(replay.id) || cachedIds.has(replay.id)) continue;
          if (!inRange(replay.uploadtime)) continue;
          const parsed = parseReplayLog(replay.log);
          const players = Object.values(parsed.players);
          const winnerId = parsed.winner ? toId(parsed.winner) : null;

          if (players.some((p) => altIds.has(toId(p)))) {
            // Una alt conocida juega esta replay: entra directo (won se calcula al final)
            foundReplays.set(replay.id, {
              replay,
              source: "reconstruido",
              posterIsWinner: false,
              tournament: serie,
            });
            log({ text: `Replay encontrada: ${replay.id}`, kind: "info" });
          } else if (winnerId && winnerId === toId(oppName) && players.length === 2) {
            const loser = players.find((p) => toId(p) !== winnerId)!;
            unknownLosses.push({ replay, loserName: loser, loserId: toId(loser) });
          }
        }

        // Inferencia de alt "desde el lado perdedor", con tres candados:
        // (a) el rival juega SOLO contra nuestro usuario en esta ronda (en pools
        //     round-robin la inferencia se desactiva: opp.safe === false),
        // (b) todas las derrotas desconocidas del post son del MISMO jugador
        //     (un Bo3 contra nuestro usuario; si hay varias víctimas es un recap
        //     de varias rondas y no se puede saber cuál es nuestro usuario), y
        // (c) ese jugador NO figura en los pairings del torneo (si figura, es
        //     otro participante con nombre propio, no una alt del scouteado).
        const distinctLosers = new Set(unknownLosses.map((u) => u.loserId));
        if (
          opp.safe &&
          unknownLosses.length > 0 &&
          distinctLosers.size === 1 &&
          !participantIds.has(unknownLosses[0].loserId)
        ) {
          addAlt(unknownLosses[0].loserName, opp.viaAlt); // en cadena: si viaAlt cae, cae esta también
          for (const u of unknownLosses) {
            foundReplays.set(u.replay.id, {
              replay: u.replay,
              source: "reconstruido",
              posterIsWinner: false,
              tournament: serie,
            });
            log({ text: `Derrota encontrada: ${u.replay.id}`, kind: "info" });
          }
        }
      }

      // 3) barrido general: hay torneos (ej. "Playoffs") donde el pairing va como
      // imagen/bracket y no podemos identificar rivales. Revisamos TODA replay de la
      // tier posteada en el thread y guardamos las que juegue una alt conocida.
      for (const post of thread.posts) {
        for (const url of post.replayLinks) {
          const slug = slugFromUrl(url);
          if (!slug || !slugMatchesFormat(slug, format)) continue;
          const replay = await cachedFetch(slug);
          if (!replay?.log || foundReplays.has(replay.id) || cachedIds.has(replay.id)) continue;
          if (!inRange(replay.uploadtime)) continue;
          const parsed = parseReplayLog(replay.log);
          if (Object.values(parsed.players).some((p) => altIds.has(toId(p)))) {
            foundReplays.set(replay.id, {
              replay,
              source: "reconstruido",
              posterIsWinner: false,
              tournament: serie,
            });
            log({ text: `Replay encontrada: ${replay.id}`, kind: "info" });
          }
        }
      }
    };

    for (const serie of series) {
      if (signal.cancelled) return [];
      log({ text: `Serie: ${serie}`, kind: "info" });

      // Threads a escanear: los propios de la serie (pueden tener MÁS rondas
      // adentro, ej. "... - Playoffs") + los hermanos por título
      const entries = new Map<number, string>();
      for (const post of userPosts) {
        const tid = post.hit.threadId;
        if (tid && seriesOf(post.hit.title) === serie) entries.set(tid, post.hit.title);
      }
      try {
        const r = await api<{ hits: SearchHit[] }>("/search-posts", {
          keywords: `"${serie}"`,
          titleOnly: true,
          newerThan: gaps[0].from !== DEFAULT_FROM ? gaps[0].from : undefined,
        });
        for (const s of r.hits) {
          if (
            s.threadId &&
            !entries.has(s.threadId) &&
            !coveredThreads.has(s.threadId) &&
            s.title.toLowerCase().startsWith(serie.toLowerCase())
          ) {
            entries.set(s.threadId, s.title);
          }
        }
      } catch {
        scanIncomplete = true;
        log({ text: `No pude listar los threads de ${serie}`, kind: "warn" });
      }

      // Escaneo en paralelo (4 threads a la vez)
      await mapLimit([...entries.entries()], 4, async ([threadId, threadTitle]) => {
        if (signal.cancelled) return;
        log({ text: `Revisando ${threadTitle}…`, kind: "info" });
        await scanThread(threadId, threadTitle, serie);
        coveredThreads.add(threadId);
      });
    }

    // ---------- FASE 3.5: torneos donde SOLO perdió (búsqueda por menciones) ----------
    // Si nunca posteó una victoria en un torneo, no hay serie que reconstruir desde
    // sus posts. Pero los pairings ("X vs usuario") lo MENCIONAN: las búsquedas ya
    // corrieron en paralelo desde el arranque; acá filtramos los threads con pinta
    // de torneo y los pasamos por el mismo escáner.
    log({ text: "Buscando torneos donde solo tuvo derrotas…", kind: "phase" });
    const mentionThreads = new Map<number, string>();
    for (const h of await mentionHitsPromise) {
      if (!h.threadId || coveredThreads.has(h.threadId) || mentionThreads.has(h.threadId))
        continue;
      if (toId(h.author) === smogonId) continue; // sus posts ya se procesaron en fase 1
      // El pairing va en el POST (snippet con "vs"); del título importa la tier
      const titleId = toId(h.title);
      const looksLikeTournament =
        /\bvs\.?\b/i.test(h.snippet) ||
        tierIds.some((t) => titleId.includes(t)) ||
        /week|round|semifinal|quarterfinal|final|playoff|qualifier|cup|classic|open/i.test(
          h.title
        );
      if (looksLikeTournament) mentionThreads.set(h.threadId, h.title);
    }
    await mapLimit([...mentionThreads.entries()], 4, async ([threadId, title]) => {
      if (signal.cancelled) return;
      log({ text: `Revisando ${title}…`, kind: "info" });
      await scanThread(threadId, title, seriesOf(title));
      coveredThreads.add(threadId);
    });
  } else {
    log({ text: "Todo el período pedido ya estaba scouteado: usando el caché", kind: "phase" });
  }

  // ---------- Candado global anti falsos positivos ----------
  // Una "alt" inferida que figura en los pairings de algún torneo escaneado es
  // en realidad OTRO usuario de Smogon (los pairings usan nombres de Smogon).
  // Se purga junto con toda la cadena de inferencias que haya originado.
  const purged = new Set<string>();
  let purgeChanged = true;
  while (purgeChanged) {
    purgeChanged = false;
    for (const id of inferredAlts) {
      if (purged.has(id)) continue;
      const origin = altOrigin.get(id);
      const originPurged = origin != null && purged.has(origin);
      if ((id !== smogonId && tournamentParticipants.has(id)) || originPurged) {
        purged.add(id);
        altIds.delete(id);
        log({
          text: `Alt descartada (es otro usuario del torneo): ${knownNames.get(id) ?? id}`,
          kind: "info",
        });
        purgeChanged = true;
      }
    }
  }

  // ---------- FASE 4: API pública de Showdown con cada alt ----------
  log({ text: "Barriendo la API pública de Showdown con sus alts…", kind: "phase" });
  for (const altId of altIds) {
    if (signal.cancelled) return [];
    try {
      const res = await fetch(
        `/showdown-replays/search.json?user=${encodeURIComponent(altId)}&format=${encodeURIComponent(format)}`
      );
      if (!res.ok) throw new Error(`Showdown respondió HTTP ${res.status}`);
      const list = (await res.json()) as Array<{ id: string; uploadtime: number }> | null;
      if (!list) continue;
      const wanted = list.filter(
        (i) =>
          !foundReplays.has(i.id) &&
          !cachedIds.has(i.id) &&
          i.uploadtime >= fromTs &&
          i.uploadtime <= toTs
      );
      await prefetch(wanted.map((i) => i.id));
      let added = 0;
      for (const item of wanted) {
        const replay = await cachedFetch(item.id);
        if (replay?.log) {
          foundReplays.set(replay.id, {
            replay,
            source: "publica",
            posterIsWinner: false,
            tournament: "Públicas",
          });
          added++;
        }
      }
      if (added > 0)
        log({ text: `${knownNames.get(altId) ?? altId}: ${added} replays públicas`, kind: "info" });
    } catch {
      scanIncomplete = true;
      // API pública caída: seguimos con lo que hay
    }
  }

  // ---------- FASE 4.5: archivo de la base de datos ----------
  // Replays guardadas por otros scouts (ej. Live Tours de esta tier) donde juegue una alt
  const archiveTeams: ScoutedTeam[] = [];
  if (dbAvailable) {
    log({ text: "Buscando en el archivo de la base de datos…", kind: "phase" });
    for (const altId of altIds) {
      if (signal.cancelled) return [];
      try {
        const { replays } = await dbApi<{ replays: any[] }>("/replays-by-player", {
          format,
          playerId: altId,
        });
        for (const row of replays) {
          if (foundReplays.has(row.id) || cachedIds.has(row.id)) continue;
          if (!inRange(row.uploadtime ?? undefined)) continue;
          try {
            const data = JSON.parse(row.data) as { teams: Record<string, PokemonSet[]> };
            const isP1 = row.p1_id === altId;
            const playerName = isP1 ? row.p1_name : row.p2_name;
            archiveTeams.push({
              replayId: row.id,
              replayUrl: `https://replay.pokemonshowdown.com/${row.id}`,
              format,
              playerName,
              opponentName: isP1 ? row.p2_name : row.p1_name,
              uploadTime: row.uploadtime ?? undefined,
              won: row.winner_id ? row.winner_id === altId : undefined,
              source: "publica",
              tournament: "Archivo APA",
              team: (isP1 ? data.teams.p1 : data.teams.p2) ?? [],
            });
            cachedIds.add(row.id);
          } catch {
            // fila corrupta: la ignoramos
          }
        }
      } catch {
        break; // DB caída a mitad de camino
      }
    }
    if (archiveTeams.length > 0) {
      log({ text: `${archiveTeams.length} replays recuperadas del archivo`, kind: "info" });
    }
  }

  // ---------- Armar resultados ----------
  const newResults: ScoutedTeam[] = [];
  const storedReplays: StoredReplayWire[] = [];
  for (const { replay, source, posterIsWinner, tournament } of foundReplays.values()) {
    const parsed = parseReplayLog(replay.log);
    storedReplays.push(
      toStoredReplay(replay.id, format, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, toId)
    );
    // ¿De qué lado juega el scouteado? Primero por alt conocida, si no por el ganador
    // (salvo que el ganador haya sido purgado por ser otro usuario del torneo)
    let slot = (["p1", "p2"] as const).find((s) => altIds.has(toId(parsed.players[s] ?? "")));
    if (!slot && posterIsWinner && parsed.winner && !purged.has(toId(parsed.winner))) {
      slot = (["p1", "p2"] as const).find(
        (s) => toId(parsed.players[s] ?? "") === toId(parsed.winner!)
      );
    }
    if (!slot) continue;
    const oppSlot = slot === "p1" ? "p2" : "p1";
    const name = parsed.players[slot] ?? "?";
    newResults.push({
      replayId: replay.id,
      replayUrl: `https://replay.pokemonshowdown.com/${replay.id}`,
      format,
      playerName: name,
      opponentName: parsed.players[oppSlot] ?? "?",
      uploadTime: replay.uploadtime,
      won: parsed.winner === undefined ? undefined : toId(parsed.winner) === toId(name),
      team: parsed.teams[slot] ?? [],
      source,
      tournament,
    });
  }

  const results = [...cachedTeams, ...archiveTeams, ...newResults];
  results.sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0));

  // ---------- Guardado en la base de datos ----------
  if (dbAvailable && !signal.cancelled) {
    try {
      await dbApi("/smogon-save", {
        smogonId,
        format,
        replays: storedReplays,
        scoutReplays: [...archiveTeams, ...newResults].map((r) => ({
          smogonId,
          format,
          replayId: r.replayId,
          source: r.source ?? "publica",
          tournament: r.tournament ?? null,
          playerName: r.playerName,
          won: r.won === undefined ? null : r.won ? 1 : 0,
        })),
        alts: [...altIds].map((id) => ({
          smogonId,
          altId: id,
          altName: knownNames.get(id) ?? id,
          source: "scout",
        })),
        // Solo se marca cobertura si el barrido fue completo y dio resultados:
        // un scout cortado a medias no debe impedir que se reintente después
        coverage: !scanIncomplete && results.length > 0 ? requestedRange : null,
      });
      log({ text: "Scout guardado en la base de datos", kind: "info" });
    } catch {
      log({ text: "No se pudo guardar el scout en la base de datos", kind: "warn" });
    }
  }

  log({
    text: `${scanIncomplete ? "Scout incompleto: reintentá para recuperar lo que faltó" : "Listo"}: ${results.length} equipos, ${altIds.size} alts identificadas`,
    kind: scanIncomplete ? "warn" : "phase",
  });
  return results;
}
