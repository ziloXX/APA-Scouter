import { parseReplayLog } from "./parser";
import { toId } from "./normalize";
import { replayLink } from "./replayUrl";
import { inferIdentity, isExtension, pairingTimeline, previousRound, resultBlocks, roundOf, type Pairing } from "./pairingEvidence";
import {
  dbApi,
  computeDateGaps,
  toStoredReplay,
  storedToScoutedTeam,
  today,
  addDays,
  type DateRange,
  type ScoutRefresh,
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
  mentions?: string[];
  evidenceText?: string;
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
  replayUrl?: string;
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
  return replayLink(url)?.slug ?? null;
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

/**
 * Nombre de la serie/torneo a partir del título del thread, cortando la etapa
 * tenga el formato que tenga: "LCPL XV - Week One" -> "LCPL XV",
 * "ADPL 8 Week 8" -> "ADPL 8", "DPP Cup XII - Round 2" -> "DPP Cup XII".
 */
export function seriesOf(title: string): string {
  const clean = title.replace(/\s*\[[^\]]*(?:tiebreak|won by)[^\]]*\]/gi, "").trim();
  const m = clean.match(
    /^(.*?)\s*(?:[-–—:]\s*)?(?:week|round|semi[ -]*final|quarter[ -]*final|grand[ -]*final|final|playoff|qualifier|pool|tiebreak)\w*\b/i
  );
  if (m && m[1].trim().length >= 3) {
    return m[1].trim().replace(/\s*[-–—:]\s*$/, "");
  }
  const idx = clean.lastIndexOf(" - ");
  return idx > 0 ? clean.slice(0, idx).trim() : clean;
}

interface FoundReplay {
  replay: ReplayJson;
  source: ScoutedTeam["source"];
  /** Serie/torneo del que salió ("Públicas" para la API de Showdown) */
  tournament: string;
}

const DEFAULT_FROM = "2007-01-01";

async function evidenceKey(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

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
 * La actualización conserva el contexto de torneos activos y consulta posts nuevos.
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
  const addAlt = (name: string) => {
    const id = toId(name);
    if (id && !altIds.has(id)) {
      altIds.add(id);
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
  const startedAt = Date.now();
  let refresh: ScoutRefresh | null = null;
  let incremental = false;
  let nextThreads: ScoutRefresh["threads"] = [];
  const skippedThreads = new Set<number>();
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
      alts: Array<{ alt_id: string; alt_name: string; source?: string }>;
      coverage: DateRange[];
      scoutReplays: any[];
      refresh?: ScoutRefresh | null;
    }>("/scout-cache", { smogonId, format });

    // Legacy winner-based associations and their derived teams must be revalidated.
    if (params.fullRescan || cache.alts.some((a) => ["scout", "pairing-v1", "pairing-v2"].includes(a.source ?? ""))) {
      cache.alts = cache.alts.filter((a) => !["scout", "pairing-v1", "pairing-v2", ...(params.fullRescan ? ["pairing-v3"] : [])].includes(a.source ?? ""));
      cache.scoutReplays = [];
      cache.coverage = [];
      cache.refresh = null;
      log({ text: "Revalidando alts antiguas mediante pairings y sustituciones", kind: "info" });
    }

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
    refresh = cache.refresh ?? null;
    incremental = !!refresh && requestedRange.from >= refresh.from && requestedRange.to >= refresh.to &&
      cache.coverage.some((range) => range.from <= requestedRange.from && range.to >= refresh!.to) &&
      gaps.every((gap) => gap.from >= refresh!.to);
    if (incremental) nextThreads = refresh!.threads.filter((thread) => thread.lastActivity >= startedAt - 30 * 86400000);
    if (cachedTeams.length > 0) {
      log({ text: `${cachedTeams.length} equipos recuperados del caché`, kind: "info" });
    }

    // Alts nuevas aportadas a mano => la cobertura guardada ya no vale: con ellas
    // la reconstrucción puede encontrar torneos/pairings que antes eran invisibles
    const altsNuevas = params.alts.map(toId).filter((id) => id && !cachedAltIds.has(id));
    if (altsNuevas.length > 0 && cache.coverage.length > 0) {
      incremental = false;
      nextThreads = [];
      gaps = [requestedRange];
      log({ text: "Alts nuevas: re-scouteando todo el período", kind: "info" });
    } else if (cache.coverage.length > 0 && cache.scoutReplays.length === 0) {
      incremental = false;
      nextThreads = [];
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
    incremental = false;
    nextThreads = [];
    cachedTeams = [];
    cachedIds.clear();
    gaps = [requestedRange];
    log({ text: "Re-scouting completo: ignorando lo guardado", kind: "info" });
  }

  // Si ya hay equipos cacheados, mostrarlos YA: el resto corre en segundo plano
  if (cachedTeams.length > 0 && onPartial && !signal.cancelled) {
    onPartial([...cachedTeams].sort((a, b) => (b.uploadTime ?? 0) - (a.uploadTime ?? 0)));
  }

  const replayCache = new Map<string, Promise<ReplayJson | null>>();
  const replayUrls = new Map<string, string>();
  const canonicalUrls = new Map<string, string>();
  const rememberUrl = (url: string) => {
    const link = replayLink(url);
    if (link && link.url.length > (replayUrls.get(link.slug)?.length ?? 0)) replayUrls.set(link.slug, link.url);
    return link?.slug ?? null;
  };
  let downloading = 0;
  const downloadQueue: Array<() => void> = [];
  const download = async (slug: string) => {
    if (downloading >= 10) await new Promise<void>((resolve) => downloadQueue.push(resolve));
    else downloading++;
    try { return signal.cancelled ? null : await fetchReplayBySlug(slug, replayFailed); }
    finally {
      const next = downloadQueue.shift();
      if (next) next(); else downloading--;
    }
  };
  const cachedFetch = async (slug: string): Promise<ReplayJson | null> => {
    if (!replayCache.has(slug)) replayCache.set(slug, download(slug));
    const replay = await replayCache.get(slug) ?? null;
    if (replay && replayUrls.has(slug)) {
      const url = replayUrls.get(slug)!;
      if (url.length > (canonicalUrls.get(replay.id)?.length ?? 0)) canonicalUrls.set(replay.id, url);
      replay.replayUrl = canonicalUrls.get(replay.id);
    }
    return replay;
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
          await cachedFetch(slug);
        }
      })
    );
  };

  const userPosts: Array<{ hit: SearchHit; text: string; replayLinks: string[] }> = [];
  const threadActivity = new Map(nextThreads.map((thread) => [thread.threadId, thread.lastActivity]));
  const rememberHits = (hits: SearchHit[]) => {
    for (const hit of hits) if (hit.threadId) {
      const date = Date.parse(hit.date);
      if (Number.isFinite(date)) threadActivity.set(hit.threadId, Math.max(threadActivity.get(hit.threadId) ?? 0, date));
    }
  };
  const isNewHit = (hit: SearchHit) => !incremental || !Number.isFinite(Date.parse(hit.date)) ||
    Date.parse(hit.date) >= refresh!.checkedAt - 60000;

  if (gaps.length > 0) {
    if (incremental) log({ text: `Actualizando desde la última búsqueda: ${refresh!.to}`, kind: "info" });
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
              newerThan: incremental ? (gap.from < refresh!.to ? gap.from : refresh!.to)
                : gap.from !== DEFAULT_FROM ? addDays(gap.from, -30) : undefined,
              olderThan: gap.to !== today() ? gap.to : undefined,
            });
            rememberHits(hits);
            out.push(...hits.filter(isNewHit));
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
        newerThan: incremental ? (gap.from < refresh!.to ? gap.from : refresh!.to)
          : gap.from !== DEFAULT_FROM ? gap.from : undefined,
        olderThan: gap.to !== today() ? gap.to : undefined,
      });
      rememberHits(hits);
      gapHits.push(...hits.filter(isNewHit));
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
        const slug = rememberUrl(url);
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
        foundReplays.set(replay.id, { replay, source: "post", tournament });
      }
    }

    // ---------- FASE 3: reconstrucción de torneos (sus derrotas) ----------
    log({ text: "Reconstruyendo torneos para encontrar derrotas…", kind: "phase" });
    const coveredThreads = new Set(userPosts.map((p) => p.hit.threadId).filter(Boolean));
    const series = [...new Set(userPosts.map((p) => seriesOf(p.hit.title)))];
    const scannedThreads: Array<{ threadId: number; title: string; serie: string; posts: ThreadPost[];
      firstPageKey: string; lastPageKey: string; lastPage: number }> = [];

    /**
     * Escanea un thread: junta TODOS los pairings donde aparece el usuario (los torneos
     * tipo "Playoffs" llevan varias rondas en un mismo thread) y revisa los posts de
     * cada rival en busca de replays donde nuestro scouteado perdió.
     */
    const scanThread = async (threadId: number, threadTitle: string, serie: string) => {
      // Releer desde el inicio: la caché antigua no conserva menciones ni ediciones de pairings.
      let fresh: { title: string; posts: ThreadPost[]; lastPage?: number } = { title: "", posts: [] };
      try {
        let fromPage = 1;
        do {
          if (signal.cancelled) return;
          const batch = await api<{ title: string; posts: ThreadPost[]; lastPage: number }>(
            "/thread", { threadId, fromPage, maxPages: 60 }
          );
          if (!batch.posts.length) throw new Error("Thread sin páginas legibles");
          fresh.title ||= batch.title;
          fresh.posts.push(...batch.posts);
          fresh.lastPage = batch.lastPage;
          const readThrough = Math.max(...batch.posts.map((p) => p.page));
          if (readThrough < fromPage) throw new Error("Paginación del thread no avanzó");
          fromPage = readThrough + 1;
        } while (fromPage <= (fresh.lastPage ?? 0) && fromPage <= 10000);
      } catch {
        scanIncomplete = true; // thread no leído: el período no queda cubierto
        return;
      }
      const lastPage = fresh.lastPage ?? 1;
      scannedThreads.push({ threadId, title: threadTitle, serie, posts: fresh.posts,
        firstPageKey: await evidenceKey(fresh.posts.filter((post) => post.page === 1)),
        lastPageKey: await evidenceKey(fresh.posts.filter((post) => post.page === lastPage)), lastPage });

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

    };

    const seriesEntries = new Map<number, { title: string; serie: string }>();
    for (const thread of nextThreads) seriesEntries.set(thread.threadId, { title: thread.title, serie: seriesOf(thread.title) });
    await mapLimit(series, 3, async (serie) => {
      if (signal.cancelled) return;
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
        rememberHits(r.hits);
        for (const s of r.hits) {
          if (
            s.threadId &&
            !entries.has(s.threadId) &&
            !coveredThreads.has(s.threadId) &&
            !/\b(?:sign[ -]?ups?|commencement|discussion|rosters?|power rankings)\b/i.test(s.title) &&
            toId(seriesOf(s.title)) === toId(serie)
          ) {
            entries.set(s.threadId, s.title);
          }
        }
      } catch {
        scanIncomplete = true;
        log({ text: `No pude listar los threads de ${serie}`, kind: "warn" });
      }

      for (const [id, title] of entries) seriesEntries.set(id, { title, serie });
    });
    // Independent tournament searches use the account pool; all thread reads share
    // one global concurrency limit instead of waiting for each series to finish.
    const allEntries = [...seriesEntries.entries()];
    const changedSeries = new Set<string>();
    const fullThreads = new Set<number>();
    await mapLimit(allEntries, 4, async ([threadId, { serie }]) => {
      const known = incremental ? refresh?.threads.find((thread) => thread.threadId === threadId) : null;
      if (known?.firstPageKey && known.lastPageKey && known.fullyCheckedAt &&
          startedAt - known.fullyCheckedAt < 86400000) {
        try {
          const first = await api<{ posts: ThreadPost[]; lastPage: number }>("/thread", { threadId, fromPage: 1, maxPages: 1 });
          const last = first.lastPage > 1
            ? await api<{ posts: ThreadPost[] }>("/thread", { threadId, fromPage: first.lastPage, maxPages: 1 }) : first;
          if (first.lastPage === known.lastPage &&
              await evidenceKey(first.posts) === known.firstPageKey &&
              await evidenceKey(last.posts) === known.lastPageKey) {
            skippedThreads.add(threadId);
            return;
          }
          changedSeries.add(serie);
        } catch { scanIncomplete = true; }
      } else if (!known) changedSeries.add(serie);
      fullThreads.add(threadId);
    });
    await mapLimit(allEntries.filter(([id, entry]) => fullThreads.has(id) || changedSeries.has(entry.serie)), 4, async ([threadId, { title, serie }]) => {
      if (signal.cancelled) return;
      skippedThreads.delete(threadId);
      log({ text: `Revisando ${title}…`, kind: "info" });
      await scanThread(threadId, title, serie);
      coveredThreads.add(threadId);
    });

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

    // Resolve the whole tournament before assigning identities: an extension posted
    // in R4 can belong to R3, including a different thread in the same series.
    const identitySeeds = new Set([smogonId, ...params.alts.map(toId)]);
    const contexts = scannedThreads.map((thread) => ({ ...thread, ...pairingTimeline(thread.posts, thread.title, tierIds) }));
    const initialAltCount = altIds.size;
    const initialIdentityIds = [...altIds].sort();
    nextThreads = incremental ? refresh!.threads.filter((thread) => skippedThreads.has(thread.threadId)) : [];
    const parsedCache = new Map<string, ReturnType<typeof parseReplayLog>>();
    const parsedReplay = (replay: ReplayJson) => {
      if (!parsedCache.has(replay.id)) parsedCache.set(replay.id, parseReplayLog(replay.log));
      return parsedCache.get(replay.id)!;
    };
    for (const context of contexts) {
      if (signal.cancelled) return [];
      const seriesFixtures = contexts.filter((c) => c.serie === context.serie).flatMap((c) => c.history);
      const participantIds = new Set(seriesFixtures.flatMap((p) => [toId(p.left), toId(p.right)]));
      const isTarget = (p: Pairing) => [p.left, p.right].some((n) => identitySeeds.has(toId(n)));
      // Skip replay downloads for unrelated rounds. Posts read from Smogon stay fresh.
      const relevant = context.history.some(isTarget) || context.posts.some((p) => identitySeeds.has(toId(p.author))) ||
        context.timeline.some(({ post, round }) => isExtension(post.text) && seriesFixtures.some((p) => p.round === previousRound(round) && isTarget(p)));
      if (!relevant) continue;
      const lastActivity = Math.min(startedAt, threadActivity.get(context.threadId) ?? startedAt);
      const previousBlocks = new Set(incremental && !changedSeries.has(context.serie)
        ? refresh?.threads.find((thread) => thread.threadId === context.threadId)?.processedBlocks ?? [] : []);
      const processedBlocks: string[] = [];
      if (lastActivity >= startedAt - 30 * 86400000) nextThreads.push({ threadId: context.threadId, title: context.title, lastActivity,
        processedBlocks, firstPageKey: context.firstPageKey, lastPageKey: context.lastPageKey,
        lastPage: context.lastPage, fullyCheckedAt: startedAt });
      log({ text: `Comprobando replays y cruces de ${context.title}…`, kind: "info" });
      const fixtureKey = await evidenceKey([seriesFixtures.map((fixture) => JSON.stringify(fixture)).sort(), requestedRange.from, initialIdentityIds]);
      const blocks = await Promise.all(context.timeline.flatMap(({ post, pairings, round }) =>
        resultBlocks(post).map(async (block) => ({ block, pairings, round, key: await evidenceKey([fixtureKey, block, pairings, round]) }))));
      const pendingBlocks = blocks.filter(({ key }) => {
        if (!previousBlocks.has(key)) return true;
        processedBlocks.push(key);
        return false;
      });
      if (incremental && refresh?.threads.some((thread) => thread.threadId === context.threadId) &&
          pendingBlocks.some(({ block }) => block.replayLinks.length > 0)) {
        const tracked = nextThreads.find((thread) => thread.threadId === context.threadId);
        if (tracked) tracked.lastActivity = startedAt;
      }
      const urls = pendingBlocks.flatMap(({ block }) => block.replayLinks);
      const slugs = urls.map(rememberUrl).filter((s): s is string => !!s && slugMatchesFormat(s, format));
      await prefetch(slugs);
      for (const { block, pairings, round, key } of pendingBlocks) {
          let fixtures = pairings;
          if (isExtension(block.text)) {
            const reference = roundOf(block.text) ?? previousRound(round);
            fixtures = reference ? seriesFixtures.filter((p) => p.round === reference) : [];
          }
          fixtures = [...new Map(fixtures.map((p) => [[toId(p.left), toId(p.right)].sort().join(":"), p])).values()];
          const opponents = new Map<string, Set<string>>();
          for (const p of fixtures) for (const [a, b] of [[p.left, p.right], [p.right, p.left]]) {
            if (!opponents.has(toId(a))) opponents.set(toId(a), new Set());
            opponents.get(toId(a))!.add(toId(b));
          }
          const ambiguous = new Set([...opponents].filter(([, names]) => names.size > 1).map(([id]) => id));
          const games: ReplayJson[] = [];
          let completeBlock = true;
          for (const url of block.replayLinks) {
            const slug = rememberUrl(url);
            if (!slug || !slugMatchesFormat(slug, format)) continue;
            const replay = await cachedFetch(slug);
            if (!replay?.log) completeBlock = false;
            if (replay?.log && inRange(replay.uploadtime)) games.push(replay);
          }
          for (const name of inferIdentity(fixtures, identitySeeds, block, games.map(parsedReplay), ambiguous)) {
            if (!participantIds.has(toId(name)) || identitySeeds.has(toId(name))) addAlt(name);
          }
          if (completeBlock) processedBlocks.push(key);
      }
    }
    // A new verified alt can make previously unrelated private games relevant.
    if (incremental && altIds.size > initialAltCount) {
      const slugs = contexts.flatMap((context) => context.posts.flatMap((post) => post.replayLinks))
        .map(rememberUrl).filter((slug): slug is string => !!slug && slugMatchesFormat(slug, format));
      await prefetch(slugs);
    }
    // Once identities are established, accept their games even when posted by a third party.
    for (const context of contexts) for (const post of context.posts) for (const url of post.replayLinks) {
      const slug = slugFromUrl(url);
      if (!slug || !replayCache.has(slug)) continue;
      const replay = await cachedFetch(slug);
      if (!replay?.log || !inRange(replay.uploadtime) || cachedIds.has(replay.id)) continue;
      if (Object.values(parsedReplay(replay).players).some((p) => altIds.has(toId(p))))
        foundReplays.set(replay.id, { replay, source: "reconstruido", tournament: context.serie });
    }
  } else {
    log({ text: "Todo el período pedido ya estaba scouteado: usando el caché", kind: "phase" });
  }

  // ---------- FASE 4: API pública de Showdown con cada alt ----------
  log({ text: "Barriendo la API pública de Showdown con sus alts…", kind: "phase" });
  await mapLimit([...altIds], 3, async (altId) => {
    if (signal.cancelled) return;
    try {
      const res = await fetch(
        `/showdown-replays/search.json?user=${encodeURIComponent(altId)}&format=${encodeURIComponent(format)}`
      );
      if (!res.ok) throw new Error(`Showdown respondió HTTP ${res.status}`);
      const list = (await res.json()) as Array<{ id: string; uploadtime: number }> | null;
      if (!list) return;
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
  });

  // ---------- FASE 4.5: archivo de la base de datos ----------
  // Replays guardadas por otros scouts (ej. Live Tours de esta tier) donde juegue una alt
  const archiveTeams: ScoutedTeam[] = [];
  if (dbAvailable) {
    log({ text: "Buscando en el archivo de la base de datos…", kind: "phase" });
    await mapLimit([...altIds], 4, async (altId) => {
      if (signal.cancelled) return;
      try {
        const { replays } = await dbApi<{ replays: any[] }>("/replays-by-player", {
          format,
          playerId: altId,
        });
        for (const row of replays) {
          if (foundReplays.has(row.id) || cachedIds.has(row.id)) continue;
          if (!inRange(row.uploadtime ?? undefined)) continue;
          try {
            const data = JSON.parse(row.data) as { teams: Record<string, PokemonSet[]>; replayUrl?: string; leads?: Record<string, string[]> };
            const isP1 = row.p1_id === altId;
            const playerName = isP1 ? row.p1_name : row.p2_name;
            archiveTeams.push({
              replayId: row.id,
              replayUrl: data.replayUrl ?? `https://replay.pokemonshowdown.com/${row.id}`,
              format,
              playerName,
              opponentName: isP1 ? row.p2_name : row.p1_name,
              uploadTime: row.uploadtime ?? undefined,
              won: row.winner_id ? row.winner_id === altId : undefined,
              source: "publica",
              tournament: "Archivo APA",
              team: (isP1 ? data.teams.p1 : data.teams.p2) ?? [],
              leads: data.leads?.[isP1 ? "p1" : "p2"],
            });
            cachedIds.add(row.id);
          } catch {
            // fila corrupta: la ignoramos
          }
        }
      } catch {
        return; // DB caída a mitad de camino
      }
    });
    if (archiveTeams.length > 0) {
      log({ text: `${archiveTeams.length} replays recuperadas del archivo`, kind: "info" });
    }
  }

  // ---------- Armar resultados ----------
  const newResults: ScoutedTeam[] = [];
  const storedReplays: StoredReplayWire[] = [];
  for (const { replay, source, tournament } of foundReplays.values()) {
    const parsed = parseReplayLog(replay.log);
    const replayUrl = canonicalUrls.get(replay.id) ?? replay.replayUrl ?? `https://replay.pokemonshowdown.com/${replay.id}`;
    storedReplays.push(
      toStoredReplay(replay.id, format, replay.uploadtime, parsed.players, parsed.teams, parsed.winner, toId,
        { leads: parsed.leads, ...(canonicalUrls.has(replay.id) || replay.replayUrl ? { replayUrl } : {}) })
    );
    // Solo identidades conocidas o verificadas; publicar una victoria no identifica al autor.
    const slot = (["p1", "p2"] as const).find((s) => altIds.has(toId(parsed.players[s] ?? "")));
    if (!slot) continue;
    const oppSlot = slot === "p1" ? "p2" : "p1";
    const name = parsed.players[slot] ?? "?";
    newResults.push({
      replayId: replay.id,
      replayUrl,
      format,
      playerName: name,
      opponentName: parsed.players[oppSlot] ?? "?",
      uploadTime: replay.uploadtime,
      won: parsed.winner === undefined ? undefined : toId(parsed.winner) === toId(name),
      team: parsed.teams[slot] ?? [],
      leads: parsed.leads[slot],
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
        identityPolicy: "pairing-v3",
        replaceDerived: !!params.fullRescan,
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
          source: params.alts.some((a) => toId(a) === id) ? "manual" : "pairing-v3",
        })),
        // Solo se marca cobertura si el barrido fue completo y dio resultados:
        // un scout cortado a medias no debe impedir que se reintente después
        coverage: !scanIncomplete && results.length > 0 ? requestedRange : null,
        refresh: !scanIncomplete && results.length > 0
          ? { ...requestedRange, checkedAt: startedAt, threads: nextThreads } : null,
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
