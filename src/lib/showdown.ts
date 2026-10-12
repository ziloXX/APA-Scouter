/**
 * Cliente de replay.pokemonshowdown.com. El navegador le pide directo (Showdown
 * permite CORS para el origen del Scouter): menos latencia y nada de tráfico por
 * Render. Si el pedido directo falla por red/CORS o Showdown responde con error
 * temporal, se reintenta una vez por el proxy del server (/showdown-replays).
 */
export interface ReplayJson {
  id: string;
  format: string;
  players?: string[];
  log: string;
  uploadtime?: number;
  /** URL completa (con el código de acceso de replays privadas) cuando se conoce */
  replayUrl?: string;
}

export interface PublicReplay {
  id: string;
  uploadtime: number;
}

const ORIGIN = "https://replay.pokemonshowdown.com";
const TIMEOUT_MS = 20_000;

/** Concurrencia razonable contra Showdown (HTTP/2: no hay tope de 6 conexiones). */
export const SHOWDOWN_CONCURRENCY = 20;

/** GET de un JSON de Showdown; 404 = null. Lanza si ni el pedido directo ni el proxy responden. */
async function showdownJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(ORIGIN + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 404) return null;
    if (res.ok) return (await res.json()) as T;
    if (res.status !== 429 && res.status < 500) throw new Error(`Showdown respondió HTTP ${res.status}`);
  } catch (error) {
    // Un error HTTP definitivo no se reintenta; red, CORS y timeout sí
    if (error instanceof Error && error.message.startsWith("Showdown respondió")) throw error;
  }
  const res = await fetch(`/showdown-replays${path}`);
  if (!res.ok) throw new Error(`Showdown respondió HTTP ${res.status}`);
  return (await res.json()) as T | null; // el proxy ya traduce 404 a null
}

export const fetchReplay = (id: string) => showdownJson<ReplayJson>(`/${id}.json`);

/** La API pública trae 51 resultados por página: el 51.º solo indica que hay más. */
export const PUBLIC_PAGE_SIZE = 50;
/** Tope de seguridad: 3000 replays públicas por alt y tier */
export const PUBLIC_MAX_PAGES = 60;

/**
 * Replays públicas de una alt en la tier, desde la más nueva hasta `fromTs`.
 * Pagina con `before` (estricto) usando uploadtime + 1 para no perder empates
 * en el borde; el solapamiento se descarta por id. complete=false si se cortó.
 * `isKnown` (solo si un scout anterior ya paginó todo): una página entera ya
 * guardada implica que lo más viejo también lo está, así que se corta ahí.
 * Ojo: las replays unlisted de smogtours no aparecen acá, solo por id.
 */
export async function searchPublicReplays(
  altId: string,
  format: string,
  fromTs: number,
  signal: { cancelled: boolean },
  isKnown?: (id: string) => boolean,
): Promise<{ items: PublicReplay[]; complete: boolean }> {
  const found = new Map<string, PublicReplay>();
  const done = (complete: boolean) => ({ items: [...found.values()], complete });
  let before: number | undefined;
  for (let page = 0; page < PUBLIC_MAX_PAGES; page++) {
    if (signal.cancelled) return done(false);
    const query =
      `user=${encodeURIComponent(altId)}&format=${encodeURIComponent(format)}` +
      (before === undefined ? "" : `&before=${before}`);
    const list = (await showdownJson<PublicReplay[]>(`/search.json?${query}`)) ?? [];
    const items = list.slice(0, PUBLIC_PAGE_SIZE);
    for (const item of items) found.set(item.id, item);
    if (list.length <= PUBLIC_PAGE_SIZE) return done(true);
    const oldest = items[items.length - 1].uploadtime;
    if (oldest < fromTs || (isKnown && items.every((item) => isKnown(item.id)))) return done(true);
    // Más de una página entera en el mismo segundo: no se puede avanzar sin perder datos
    if (before !== undefined && oldest + 1 >= before) break;
    before = oldest + 1;
  }
  return done(false);
}
