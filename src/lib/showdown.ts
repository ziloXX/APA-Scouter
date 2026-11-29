/**
 * Cliente de replay.pokemonshowdown.com. El navegador le pide directo (Showdown
 * permite CORS para el origen del Scouter): menos latencia y nada de tráfico por
 * Render. El origen de Showdown suele saturarse (Cloudflare responde 522/524 a
 * los ~20 s, y un 522 llega sin CORS, así que el navegador lo ve como error de
 * red): cada pedido se reintenta con espera creciente y, como último intento,
 * pasa por el proxy del server (/showdown-replays).
 */
import { IS_DEMO_MODE } from "./demoMode";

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
/** Showdown a veces tarda 30 s en responder bien; más que eso suele terminar en 524 */
const TIMEOUT_MS = 35_000;
/** Intentos directos antes de pasar por el proxy */
const DIRECT_ATTEMPTS = 3;

/**
 * Descargas simultáneas contra Showdown. Más no acelera: el origen se satura y
 * empieza a responder 522, que hay que reintentar.
 */
export const SHOWDOWN_CONCURRENCY = 12;

class DefinitiveHttpError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const backoff = (attempt: number) => 1500 * 2 ** attempt + Math.random() * 1000;
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

/** Un pedido: 404 = null, error temporal = lanza Error, error definitivo = DefinitiveHttpError. */
async function attempt<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (res.ok) return (await res.json()) as T | null; // el proxy ya traduce 404 a null
  await res.body?.cancel().catch(() => {});
  const error = `Showdown respondió HTTP ${res.status}`;
  throw retryable(res.status) ? new Error(error) : new DefinitiveHttpError(error);
}

/** GET de un JSON de Showdown; 404 = null. Lanza si se agotan los reintentos. */
async function showdownJson<T>(path: string): Promise<T | null> {
  let lastError: unknown;
  const maxAttempts = IS_DEMO_MODE ? DIRECT_ATTEMPTS : DIRECT_ATTEMPTS + 1;
  for (let i = 0; i < maxAttempts; i++) {
    if (i > 0) await sleep(backoff(i - 1));
    try {
      // El último intento va por el proxy: cubre CORS y fallas de red del navegador
      return await attempt<T>(i < DIRECT_ATTEMPTS ? ORIGIN + path : `/showdown-replays${path}`);
    } catch (error) {
      if (error instanceof DefinitiveHttpError) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No se pudo consultar Showdown");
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
