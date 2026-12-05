import { toId } from "../normalize";
import { smogonApi } from "../apiClient";
import { mapLimit } from "../concurrency";
import { replayLink } from "../replayUrl";
import {
  inferIdentity,
  isExtension,
  pairingKey,
  pairingTimeline,
  previousRound,
  resultBlocks,
  roundOf,
  type Pairing,
  type PairingPost,
} from "../pairingEvidence";
import type { ReplayJson } from "../showdown";
import type { SearchHit, ThreadPage, ThreadPost } from "../smogonTypes";
import { DEFAULT_FROM, evidenceKey, seriesOf, slugMatchesFormat } from "./format";
import type { ScoutRun } from "./run";

interface UserPost {
  hit: SearchHit;
  text: string;
  replayLinks: string[];
}

interface ScannedThread {
  threadId: number;
  title: string;
  serie: string;
  posts: ThreadPost[];
  firstPageKey: string;
  lastPageKey: string;
  lastPage: number;
}

const DAY_MS = 86400000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Fases de Smogon sobre los rangos sin scoutear: posts propios (fase 1),
 * reconstrucción de sus torneos (fase 3) y de los torneos donde solo perdió
 * (fase 3.5), y verificación de identidades con los pairings de cada serie.
 */
export async function scanForum(run: ScoutRun): Promise<void> {
  const { log } = run;
  if (run.incremental) log({ text: `Actualizando desde la última búsqueda: ${run.refresh!.to}`, kind: "info" });

  // Las búsquedas de menciones (fase 3.5) arrancan YA, en paralelo con la fase 1:
  // el pool de cuentas las reparte y se consumen más adelante
  const mentionHits = searchMentions(run);

  const userPosts = await findOwnPosts(run);
  if (run.signal.cancelled) return;
  await collectOwnReplays(run, userPosts);
  if (run.signal.cancelled) return;

  log({ text: "Reconstruyendo torneos para encontrar derrotas…", kind: "phase" });
  const covered = new Set(userPosts.map((p) => p.hit.threadId).filter((id): id is number => !!id));
  const scanned: ScannedThread[] = [];
  const changedSeries = await scanOwnTournaments(run, userPosts, covered, scanned);

  log({ text: "Buscando torneos donde solo tuvo derrotas…", kind: "phase" });
  await scanMentionedTournaments(run, await mentionHits, covered, scanned);

  await resolveIdentities(run, scanned, changedSeries);
}

/**
 * Búsquedas de "nombre" en todo el foro: los pairings lo mencionan aunque nunca
 * haya posteado. Van en paralelo: el server las reparte entre su pool de cuentas
 * (cada cuenta espera ~11 s de anti-flood entre búsquedas).
 */
async function searchMentions(run: ScoutRun): Promise<SearchHit[]> {
  const out: SearchHit[] = [];
  const queries = run.gaps.flatMap((gap) => [run.params.smogonUser, ...run.params.alts].map((name) => ({ gap, name })));
  await mapLimit(queries, 4, async ({ gap, name }) => {
    if (run.signal.cancelled) return;
    try {
      // Los pairings se postean AL INICIO de la ronda, que puede ser previo al
      // rango pedido: se busca desde 30 días antes (las replays igual se filtran)
      const { hits } = await smogonApi<{ hits: SearchHit[] }>("/search-posts", {
        keywords: `"${name}"`,
        ...run.searchWindow(gap, 30),
      });
      run.rememberHits(hits);
      out.push(...hits.filter(run.isNewHit));
    } catch (error) {
      run.incomplete = true;
      run.log({ text: `La búsqueda de menciones tuvo problemas: ${errorText(error)}`, kind: "warn" });
    }
  });
  return out;
}

/** Fase 1: posts del propio usuario en Smogon con la tier en el texto. */
async function findOwnPosts(run: ScoutRun): Promise<UserPost[]> {
  const { params, log } = run;
  log({ text: `Buscando posts de ${params.smogonUser} en Smogon…`, kind: "phase" });
  const hits: SearchHit[] = [];
  for (const gap of run.gaps) {
    if (run.signal.cancelled) return [];
    try {
      const result = await smogonApi<{ hits: SearchHit[]; unknownUser?: string }>("/search-posts", {
        keywords: run.format,
        users: params.smogonUser,
        ...run.searchWindow(gap),
      });
      if (result.unknownUser !== undefined) {
        // Ninguna otra ventana va a encontrarlo: se sigue con menciones y replays públicas
        log({
          text: `Smogon no tiene ningún usuario llamado "${params.smogonUser}". Revisá el nombre exacto en el foro (puede llevar espacios, por ejemplo); sin eso no se ven sus propios posts.`,
          kind: "notice",
        });
        break;
      }
      run.rememberHits(result.hits);
      hits.push(...result.hits.filter(run.isNewHit));
    } catch (error) {
      // Como el resto de las búsquedas: el scout sigue (las replays públicas no
      // dependen de Smogon) pero queda incompleto y no marca cobertura
      run.incomplete = true;
      log({
        text: `No se pudieron buscar los posts de ${params.smogonUser}: ${errorText(error)}`,
        kind: "warn",
      });
    }
  }
  const posts: UserPost[] = [];
  await mapLimit(
    hits.filter((hit) => !/\/profile-posts\//i.test(hit.postUrl)),
    5,
    async (hit) => {
      if (run.signal.cancelled) return;
      try {
        posts.push({ hit, ...(await smogonApi<{ text: string; replayLinks: string[] }>("/post", { url: hit.postUrl })) });
      } catch (error) {
        run.incomplete = true;
        log({ text: `No se pudo leer un post: ${errorText(error)}`, kind: "warn" });
      }
    },
  );
  if (!run.signal.cancelled) log({ text: `${posts.length} posts encontrados`, kind: "info" });
  return posts;
}

/** Replays que el propio usuario linkeó en sus posts. */
async function collectOwnReplays(run: ScoutRun, posts: UserPost[]) {
  const tournamentBySlug = new Map<string, string>();
  for (const post of posts)
    for (const url of post.replayLinks) {
      const slug = run.replays.remember(url);
      if (slug && slugMatchesFormat(slug, run.format) && !tournamentBySlug.has(slug)) {
        tournamentBySlug.set(slug, seriesOf(post.hit.title));
      }
    }
  await run.replays.prefetch(tournamentBySlug.keys());
  for (const [slug, tournament] of tournamentBySlug) {
    if (run.signal.cancelled) return;
    const replay = await run.replays.get(slug);
    if (replay?.log && !run.cachedIds.has(replay.id) && run.inRange(replay.uploadtime)) {
      run.found.set(replay.id, { replay, source: "post", tournament });
    }
  }
}

/** Lotes de 12 páginas por request para evitar timeouts del proxy de Render en threads largos. */
const THREAD_PAGE_BATCH = 12;

/** Lee un thread entero: pairings de todas sus rondas y los posts de cada rival. */
async function scanThread(run: ScoutRun, scanned: ScannedThread[], threadId: number, title: string, serie: string) {
  // Releer desde el inicio: la caché antigua no conserva menciones ni ediciones de pairings.
  const posts: ThreadPost[] = [];
  let lastPage = 0;
  try {
    let fromPage = 1;
    do {
      if (run.signal.cancelled) return;
      const batch = await smogonApi<ThreadPage>("/thread", { threadId, fromPage, maxPages: THREAD_PAGE_BATCH });
      if (!batch.posts.length) throw new Error("Thread sin páginas legibles");
      posts.push(...batch.posts);
      lastPage = batch.lastPage;
      const readThrough = Math.max(...batch.posts.map((p) => p.page));
      if (readThrough < fromPage) throw new Error("Paginación del thread no avanzó");
      fromPage = readThrough + 1;
    } while (fromPage <= lastPage && fromPage <= 10000);
  } catch (error) {
    run.incomplete = true; // thread no leído: el período no queda cubierto
    run.log({ text: `No se pudo leer ${title}: ${errorText(error)}`, kind: "warn" });
    return;
  }
  lastPage ||= 1;
  scanned.push({
    threadId,
    title,
    serie,
    posts,
    lastPage,
    firstPageKey: await evidenceKey(posts.filter((post) => post.page === 1)),
    lastPageKey: await evidenceKey(posts.filter((post) => post.page === lastPage)),
  });
}

const NOT_A_ROUND = /\b(?:sign[ -]?ups?|commencement|discussion|rosters?|power rankings)\b/i;

/**
 * Fase 3: series donde posteó y sus threads hermanos. Un torneo activo que no
 * cambió desde la actualización anterior se omite con una consulta liviana.
 * Devuelve las series con cambios (su evidencia previa ya no vale).
 */
async function scanOwnTournaments(
  run: ScoutRun,
  userPosts: UserPost[],
  covered: Set<number>,
  scanned: ScannedThread[],
) {
  const { log, refresh } = run;
  const entries = new Map<number, { title: string; serie: string }>();
  for (const thread of run.nextThreads)
    entries.set(thread.threadId, { title: thread.title, serie: seriesOf(thread.title) });

  await mapLimit(new Set(userPosts.map((p) => seriesOf(p.hit.title))), 3, async (serie) => {
    if (run.signal.cancelled) return;
    log({ text: `Serie: ${serie}`, kind: "info" });
    // Threads de la serie: los propios (pueden tener MÁS rondas adentro, ej.
    // "... - Playoffs") + los hermanos por título
    const threads = new Map<number, string>();
    for (const post of userPosts) {
      if (post.hit.threadId && seriesOf(post.hit.title) === serie) threads.set(post.hit.threadId, post.hit.title);
    }
    try {
      const { hits } = await smogonApi<{ hits: SearchHit[] }>("/search-posts", {
        keywords: `"${serie}"`,
        titleOnly: true,
        newerThan: run.gaps[0].from !== DEFAULT_FROM ? run.gaps[0].from : undefined,
      });
      run.rememberHits(hits);
      for (const hit of hits) {
        if (
          hit.threadId &&
          !threads.has(hit.threadId) &&
          !covered.has(hit.threadId) &&
          !NOT_A_ROUND.test(hit.title) &&
          toId(seriesOf(hit.title)) === toId(serie)
        ) {
          threads.set(hit.threadId, hit.title);
        }
      }
    } catch (error) {
      run.incomplete = true;
      log({ text: `No pude listar los threads de ${serie}: ${errorText(error)}`, kind: "warn" });
    }
    for (const [id, title] of threads) entries.set(id, { title, serie });
  });

  // Las búsquedas usan el pool de cuentas; las lecturas de threads comparten un
  // único límite en vez de esperar a que termine cada serie.
  const all = [...entries];
  const changedSeries = new Set<string>();
  const needsFullRead = new Set<number>();
  await mapLimit(all, 4, async ([threadId, { serie }]) => {
    const known = run.incremental ? refresh?.threads.find((thread) => thread.threadId === threadId) : null;
    if (
      known?.firstPageKey &&
      known.lastPageKey &&
      known.fullyCheckedAt &&
      run.startedAt - known.fullyCheckedAt < DAY_MS
    ) {
      try {
        const first = await smogonApi<ThreadPage>("/thread", { threadId, fromPage: 1, maxPages: 1 });
        const last =
          first.lastPage > 1
            ? await smogonApi<ThreadPage>("/thread", { threadId, fromPage: first.lastPage, maxPages: 1 })
            : first;
        if (
          first.lastPage === known.lastPage &&
          (await evidenceKey(first.posts)) === known.firstPageKey &&
          (await evidenceKey(last.posts)) === known.lastPageKey
        ) {
          run.skippedThreads.add(threadId);
          return;
        }
        changedSeries.add(serie);
      } catch (error) {
        // Sin la consulta liviana se relee entero: si eso anda, no falta nada
        log({ text: `No se pudo comprobar ${threadId}, se relee entero: ${errorText(error)}`, kind: "info" });
      }
    } else if (!known) changedSeries.add(serie);
    needsFullRead.add(threadId);
  });
  await mapLimit(
    all.filter(([id, entry]) => needsFullRead.has(id) || changedSeries.has(entry.serie)),
    4,
    async ([threadId, { title, serie }]) => {
      if (run.signal.cancelled) return;
      run.skippedThreads.delete(threadId);
      log({ text: `Revisando ${title}…`, kind: "info" });
      await scanThread(run, scanned, threadId, title, serie);
      covered.add(threadId);
    },
  );
  return changedSeries;
}

const LOOKS_LIKE_ROUND = /week|round|semifinal|quarterfinal|final|playoff|qualifier|cup|classic|open/i;

/**
 * Fase 3.5: torneos donde SOLO perdió. Si nunca posteó una victoria no hay serie
 * que reconstruir desde sus posts, pero los pairings ("X vs usuario") lo mencionan.
 */
async function scanMentionedTournaments(
  run: ScoutRun,
  hits: SearchHit[],
  covered: Set<number>,
  scanned: ScannedThread[],
) {
  const threads = new Map<number, string>();
  for (const hit of hits) {
    if (!hit.threadId || covered.has(hit.threadId) || threads.has(hit.threadId)) continue;
    if (toId(hit.author) === run.smogonId) continue; // sus posts ya se procesaron en la fase 1
    // El pairing va en el POST (snippet con "vs"); del título importa la tier
    const titleId = toId(hit.title);
    if (
      /\bvs\.?\b/i.test(hit.snippet) ||
      run.tierIds.some((t) => titleId.includes(t)) ||
      LOOKS_LIKE_ROUND.test(hit.title)
    ) {
      threads.set(hit.threadId, hit.title);
    }
  }
  await mapLimit(threads, 4, async ([threadId, title]) => {
    if (run.signal.cancelled) return;
    run.log({ text: `Revisando ${title}…`, kind: "info" });
    await scanThread(run, scanned, threadId, title, seriesOf(title));
    covered.add(threadId);
  });
}

type ThreadContext = ScannedThread & ReturnType<typeof pairingTimeline>;
type ResultBlock = ThreadContext["timeline"][number] & { block: PairingPost; key: string };

/**
 * Asigna identidades con la evidencia de cada serie completa (una extensión
 * posteada en R4 puede ser de R3, incluso en otro thread) y después acepta las
 * partidas de esas identidades aunque las haya posteado un tercero.
 */
async function resolveIdentities(run: ScoutRun, scanned: ScannedThread[], changedSeries: Set<string>) {
  const contexts: ThreadContext[] = scanned.map((thread) => ({
    ...thread,
    ...pairingTimeline(thread.posts, thread.title, run.tierIds),
  }));
  const seeds = new Set([run.smogonId, ...run.params.alts.map(toId)]);
  const initialAltCount = run.altIds.size;
  const initialIdentityIds = [...run.altIds].sort();
  run.nextThreads = run.incremental
    ? run.refresh!.threads.filter((thread) => run.skippedThreads.has(thread.threadId))
    : [];

  for (const context of contexts) {
    if (run.signal.cancelled) return;
    const seriesFixtures = contexts.filter((c) => c.serie === context.serie).flatMap((c) => c.history);
    if (!isRelevant(context, seriesFixtures, seeds)) continue;
    await verifyThread(run, context, seriesFixtures, seeds, initialIdentityIds, changedSeries);
  }

  // Una alt nueva puede volver relevantes partidas privadas que antes no lo eran
  if (run.incremental && run.altIds.size > initialAltCount) {
    await run.replays.prefetch(
      formatSlugs(
        run,
        contexts.flatMap((context) => context.posts.flatMap((post) => post.replayLinks)),
      ),
    );
  }
  await acceptKnownIdentities(run, contexts);
}

const formatSlugs = (run: ScoutRun, urls: string[]) =>
  urls.map(run.replays.remember).filter((slug): slug is string => !!slug && slugMatchesFormat(slug, run.format));

/** ¿El thread puede tener partidas del scouteado? Las rondas ajenas se omiten (sin descargas). */
function isRelevant(context: ThreadContext, seriesFixtures: Pairing[], seeds: Set<string>) {
  const isTarget = (p: Pairing) => [p.left, p.right].some((n) => seeds.has(toId(n)));
  return (
    context.history.some(isTarget) ||
    context.posts.some((p) => seeds.has(toId(p.author))) ||
    context.timeline.some(
      ({ post, round }) =>
        isExtension(post.text) && seriesFixtures.some((p) => p.round === previousRound(round) && isTarget(p)),
    )
  );
}

/** Revisa los bloques de resultados de un thread que cambiaron desde la última vez. */
async function verifyThread(
  run: ScoutRun,
  context: ThreadContext,
  seriesFixtures: Pairing[],
  seeds: Set<string>,
  initialIdentityIds: string[],
  changedSeries: Set<string>,
) {
  const { refresh, startedAt } = run;
  const known = run.incremental ? refresh?.threads.find((thread) => thread.threadId === context.threadId) : undefined;
  const previousBlocks = new Set(!changedSeries.has(context.serie) ? (known?.processedBlocks ?? []) : []);
  const processedBlocks: string[] = [];
  const lastActivity = Math.min(startedAt, run.threadActivity.get(context.threadId) ?? startedAt);
  const tracked = run.isRecent(lastActivity)
    ? {
        threadId: context.threadId,
        title: context.title,
        lastActivity,
        processedBlocks,
        firstPageKey: context.firstPageKey,
        lastPageKey: context.lastPageKey,
        lastPage: context.lastPage,
        fullyCheckedAt: startedAt,
      }
    : undefined;
  if (tracked) run.nextThreads.push(tracked);
  run.log({ text: `Comprobando replays y cruces de ${context.title}…`, kind: "info" });

  // Cada bloque de resultados se evalúa una vez por estado de la serie
  const fixtureKey = await evidenceKey([
    seriesFixtures.map((fixture) => JSON.stringify(fixture)).sort(),
    run.requestedRange.from,
    initialIdentityIds,
  ]);
  const blocks: ResultBlock[] = await Promise.all(
    context.timeline.flatMap((entry) =>
      resultBlocks(entry.post).map(async (block) => ({
        ...entry,
        block,
        key: await evidenceKey([fixtureKey, block, entry.pairings, entry.round]),
      })),
    ),
  );
  const pending = blocks.filter(({ key }) => {
    if (!previousBlocks.has(key)) return true;
    processedBlocks.push(key);
    return false;
  });
  // Un torneo activo con resultados nuevos sigue activo
  if (known && tracked && pending.some(({ block }) => block.replayLinks.length > 0)) tracked.lastActivity = startedAt;
  await run.replays.prefetch(
    formatSlugs(
      run,
      pending.flatMap(({ block }) => block.replayLinks),
    ),
  );

  const participantIds = new Set(seriesFixtures.flatMap((p) => [toId(p.left), toId(p.right)]));
  for (const entry of pending) {
    if (await checkBlock(run, entry, seriesFixtures, seeds, participantIds)) processedBlocks.push(entry.key);
  }
}

/** Cruces a los que se refiere un bloque: los de su ronda, o los de la anterior si es una extensión. */
function fixturesFor({ block, pairings, round }: ResultBlock, seriesFixtures: Pairing[]): Pairing[] {
  let fixtures = pairings;
  if (isExtension(block.text)) {
    const reference = roundOf(block.text) ?? previousRound(round);
    fixtures = reference ? seriesFixtures.filter((p) => p.round === reference) : [];
  }
  return [...new Map(fixtures.map((p) => [pairingKey(p), p])).values()];
}

/** Jugadores con más de un rival posible en estos cruces (pools). */
function ambiguousPlayers(fixtures: Pairing[]): Set<string> {
  const opponents = new Map<string, Set<string>>();
  for (const p of fixtures)
    for (const [a, b] of [
      [p.left, p.right],
      [p.right, p.left],
    ]) {
      if (!opponents.has(toId(a))) opponents.set(toId(a), new Set());
      opponents.get(toId(a))!.add(toId(b));
    }
  return new Set([...opponents].filter(([, names]) => names.size > 1).map(([id]) => id));
}

/** Infiere identidades de un bloque. Devuelve si se pudo evaluar entero (todas sus replays bajaron). */
async function checkBlock(
  run: ScoutRun,
  entry: ResultBlock,
  seriesFixtures: Pairing[],
  seeds: Set<string>,
  participantIds: Set<string>,
) {
  const fixtures = fixturesFor(entry, seriesFixtures);
  const games: ReplayJson[] = [];
  let complete = true;
  for (const slug of formatSlugs(run, entry.block.replayLinks)) {
    const replay = await run.replays.get(slug);
    if (!replay?.log) complete = false;
    else if (run.inRange(replay.uploadtime)) games.push(replay);
  }
  for (const name of inferIdentity(
    fixtures,
    seeds,
    entry.block,
    games.map(run.replays.parse),
    ambiguousPlayers(fixtures),
  )) {
    if (!participantIds.has(toId(name)) || seeds.has(toId(name))) run.addAlt(name);
  }
  return complete;
}

/** Con las identidades establecidas, sus partidas valen aunque las haya posteado un tercero. */
async function acceptKnownIdentities(run: ScoutRun, contexts: ThreadContext[]) {
  for (const context of contexts)
    for (const post of context.posts)
      for (const url of post.replayLinks) {
        const slug = replayLink(url)?.slug;
        if (!slug || !run.replays.has(slug)) continue;
        const replay = await run.replays.get(slug);
        if (!replay?.log || !run.inRange(replay.uploadtime) || run.cachedIds.has(replay.id)) continue;
        if (Object.values(run.replays.parse(replay).players).some((p) => run.altIds.has(toId(p)))) {
          run.found.set(replay.id, { replay, source: "reconstruido", tournament: context.serie });
        }
      }
}
