import { parseReplayLog } from "../parser";
import { replayLink } from "../replayUrl";
import { limiter, mapLimit } from "../concurrency";
import { fetchReplay, SHOWDOWN_CONCURRENCY, type ReplayJson } from "../showdown";

export type ParsedReplay = ReturnType<typeof parseReplayLog>;

/**
 * Replays de un scout: cada slug se baja una sola vez (con un tope global de
 * descargas simultáneas) y cada log se parsea una sola vez. Recuerda la URL más
 * larga vista por replay, que es la que trae el código de acceso de las privadas.
 */
export function createReplayStore(signal: { cancelled: boolean }, onFailure: () => void) {
  const downloads = new Map<string, Promise<ReplayJson | null>>();
  const urlBySlug = new Map<string, string>();
  const urlById = new Map<string, string>();
  const parsed = new WeakMap<ReplayJson, ParsedReplay>();
  const slot = limiter(SHOWDOWN_CONCURRENCY);
  let failures = 0;

  const download = (slug: string) =>
    slot(async () => {
      if (signal.cancelled) return null;
      try {
        return await fetchReplay(slug);
      } catch {
        failures++;
        onFailure(); // replay sin bajar: el scout queda incompleto
        return null;
      }
    });

  const store = {
    /** Registra un link de replay y devuelve su slug (null si no es una replay de Showdown). */
    remember(url: string): string | null {
      const link = replayLink(url);
      if (link && link.url.length > (urlBySlug.get(link.slug)?.length ?? 0)) urlBySlug.set(link.slug, link.url);
      return link?.slug ?? null;
    },

    has: (slug: string) => downloads.has(slug),

    /** Replays que no se pudieron bajar ni después de los reintentos */
    get failures() {
      return failures;
    },

    async get(slug: string): Promise<ReplayJson | null> {
      if (!downloads.has(slug)) downloads.set(slug, download(slug));
      const replay = (await downloads.get(slug)) ?? null;
      const url = urlBySlug.get(slug);
      if (replay && url) {
        if (url.length > (urlById.get(replay.id)?.length ?? 0)) urlById.set(replay.id, url);
        replay.replayUrl = urlById.get(replay.id);
      }
      return replay;
    },

    /** Baja al caché todos los slugs en paralelo, en vez de uno por vez. */
    prefetch: (slugs: Iterable<string>) =>
      mapLimit(
        [...new Set(slugs)].filter((slug) => !downloads.has(slug)),
        SHOWDOWN_CONCURRENCY,
        async (slug) => {
          if (!signal.cancelled) await store.get(slug);
        },
      ),

    parse(replay: ReplayJson): ParsedReplay {
      if (!parsed.has(replay)) parsed.set(replay, parseReplayLog(replay.log));
      return parsed.get(replay)!;
    },

    /** URL con código de acceso, si la replay llegó por un link privado. */
    privateUrl: (replayId: string) => urlById.get(replayId),
  };
  return store;
}

export type ReplayStore = ReturnType<typeof createReplayStore>;
