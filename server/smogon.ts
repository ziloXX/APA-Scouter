import { parse, type HTMLElement } from "node-html-parser";
import { replayLink } from "../src/lib/replayUrl";
import type { SearchHit, ThreadPage, ThreadPost } from "../src/lib/smogonTypes";
import { limiter, mapLimit } from "../src/lib/concurrency";
import { log } from "./log";

export type { SearchHit, ThreadPost };

const BASE = "https://www.smogon.com/forums";

// Relay opcional (Cloudflare Worker) para hosts cuyas IPs Smogon bloquea (ej. Render).
// Si SMOGON_RELAY_URL está definida, todo el tráfico a smogon.com pasa por ahí.
const RELAY_URL = (() => {
  let u = (process.env.SMOGON_RELAY_URL ?? "").trim().replace(/\/$/, "");
  if (u && !/^https?:\/\//.test(u)) u = "https://" + u; // tolerar URL sin esquema
  return u;
})();
const RELAY_KEY = process.env.SMOGON_RELAY_KEY ?? "";
const REPLAY_RE = /https?:\/\/replay\.pokemonshowdown\.com\/[A-Za-z0-9][A-Za-z0-9-]*(?:\?[^\s<>"']*)?/g;

export interface SearchOpts {
  keywords?: string;
  users?: string;
  threadId?: number;
  newerThan?: string;
  olderThan?: string;
  titleOnly?: boolean;
  maxPages?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function extractReplayLinks(html: string): string[] {
  const root = parse(html);
  const links = [
    ...root.querySelectorAll("a[href]").map((a) => a.getAttribute("href") ?? ""),
    ...(root.structuredText.match(REPLAY_RE) ?? []),
  ];
  const bySlug = new Map<string, string>();
  for (const raw of links) {
    const link = replayLink(raw.replace(/[).,;!]+$/, ""));
    if (link && link.url.length > (bySlug.get(link.slug)?.length ?? 0)) bySlug.set(link.slug, link.url);
  }
  return [...bySlug.values()];
}

/** Conserva negritas de resultados y límites de links sin exponer HTML arbitrario del foro. */
function evidenceText(html: string): string {
  const root = parse(html);
  for (const a of root.querySelectorAll("a[href]")) {
    const link = replayLink(a.getAttribute("href") ?? "");
    if (link) a.set_content(link.url);
  }
  for (const b of root.querySelectorAll("b, strong")) b.set_content(`**${b.innerHTML}**`);
  return root.structuredText;
}

const TOKEN_RE = /name="_xfToken"\s+value="([^"]+)"/;
/** Respuesta de XenForo a un token CSRF vencido o inválido */
const SECURITY_ERROR_RE = /security error|security token|página ha expirado|page has expired/i;

/** Páginas simultáneas por cuenta (threads, posts y páginas de resultados). */
const PAGE_CONCURRENCY = 4;

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

/** Mayor número de página del paginador de XenForo (0 si no hay paginador). */
function lastPageNumber(root: HTMLElement): number {
  let last = 0;
  for (const nav of root.querySelectorAll(".pageNav-page")) {
    const n = Number(nav.text.trim());
    if (!isNaN(n) && n > last) last = n;
  }
  return last;
}

/** Una página de un thread: título, último número de página y posts (sin citas). */
export function parseThreadPage(html: string, threadId: number, page: number) {
  const root = parse(html);
  let title = "";
  const h1 = root.querySelector("h1.p-title-value");
  if (h1) {
    for (const label of h1.querySelectorAll(".label, .label-append")) label.remove();
    title = h1.text.trim();
  }
  const articles = root.querySelectorAll("article.message--post");
  if (articles.length === 0) throw new Error(`Smogon devolvió una página vacía del thread ${threadId}: ${page}`);
  const posts: ThreadPost[] = articles.map((a) => {
    const wrapper = a.querySelector(".bbWrapper");
    if (wrapper) for (const s of wrapper.querySelectorAll("script, style, blockquote, .bbCodeBlock--quote")) s.remove();
    return {
      author: a.getAttribute("data-author") ?? "",
      postId: Number(a.getAttribute("data-content")?.replace("post-", "")) || null,
      page,
      text: wrapper?.structuredText ?? "",
      evidenceText: evidenceText(wrapper?.innerHTML ?? ""),
      mentions: wrapper?.querySelectorAll("a.username[data-user-id]").map((m) => m.text.trim().replace(/^@/, "")) ?? [],
      replayLinks: extractReplayLinks(wrapper?.innerHTML ?? ""),
    };
  });
  return { title, posts, lastPage: Math.max(page, lastPageNumber(root)) };
}

function idsFromHref(href: string): { threadId: number | null; postId: number | null } {
  const threadId = href.match(/threads\/(?:[^/]*?\.)?(\d+)\//)?.[1];
  const postId = href.match(/post-(\d+)/)?.[1];
  return { threadId: threadId ? Number(threadId) : null, postId: postId ? Number(postId) : null };
}

/**
 * Cliente de Smogon (XenForo) con sesión persistente.
 * Maneja login, cookies, tokens CSRF y el límite anti-flood del buscador.
 */
export class SmogonClient {
  private cookies = new Map<string, string>();
  private loggedIn = false;
  private loginPromise?: Promise<void>;
  private lastSearchAt = 0;
  /** Cola interna: dos búsquedas de ESTA cuenta nunca chocan entre sí con el anti-flood */
  private searchQueue: Promise<unknown> = Promise.resolve();
  private pendingSearches = 0;
  private responseUrls = new WeakMap<Response, string>();
  private csrfToken: string | null = null;
  private pageSlot = limiter(PAGE_CONCURRENCY);

  /** Cantidad de búsquedas esperando/en curso en esta cuenta (para que el pool elija la más libre) */
  get searchLoad(): number {
    return this.pendingSearches;
  }

  /**
   * Estimación de cuándo esta cuenta puede ejecutar una búsqueda nueva
   * (anti-flood ~11s por cuenta + su cola pendiente). El pool elige el mínimo:
   * así las búsquedas consecutivas de un mismo scout rotan de cuenta sin esperar.
   */
  get availableAt(): number {
    return Math.max(Date.now(), this.lastSearchAt + 11000) + this.pendingSearches * 11000;
  }

  constructor(
    private user: string,
    private pass: string,
  ) {}

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private storeCookies(res: Response) {
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(";");
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  /** fetch con cookies y seguimiento manual de redirects (para capturar set-cookie) */
  private async request(url: string, init: RequestInit = {}, hops = 0): Promise<Response> {
    const target = new URL(url);
    if (target.origin !== "https://www.smogon.com" || target.username || target.password) {
      throw new Error("Smogon intentó redirigir a un destino no permitido");
    }
    // La lógica trabaja siempre con URLs de smogon.com; el reemplazo por el
    // relay ocurre solo en el momento del fetch
    const fetchUrl = RELAY_URL ? url.replace(/^https:\/\/www\.smogon\.com/, RELAY_URL) : url;
    const res = await fetch(fetchUrl, {
      ...init,
      signal: AbortSignal.timeout(30_000),
      redirect: "manual",
      headers: {
        // Headers de navegador real: Cloudflare desconfía de fetch pelado desde datacenters
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "accept-language": "en-US,en;q=0.9,es;q=0.8",
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "same-origin",
        cookie: this.cookieHeader(),
        ...(RELAY_URL ? { "x-relay-key": RELAY_KEY } : {}),
        ...(init.headers ?? {}),
      },
    });
    this.responseUrls.set(res, url); // Con relay, Response.url apunta al relay: se guarda la URL lógica de Smogon.
    this.storeCookies(res);
    if (res.status >= 300 && res.status < 400 && hops < 5) {
      const loc = res.headers.get("location");
      if (loc) {
        await res.arrayBuffer(); // liberar el body
        return this.request(new URL(loc, url).href, { method: "GET" }, hops + 1);
      }
    }
    return res;
  }

  /** GET de una página, con a lo sumo PAGE_CONCURRENCY por cuenta y un reintento ante 429/503. */
  private getHtml(url: string): Promise<string> {
    return this.pageSlot(async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await this.request(url);
        if (res.ok) {
          const html = await res.text();
          this.rememberToken(html);
          return html;
        }
        await res.body?.cancel();
        if (attempt === 0 && (res.status === 429 || res.status === 503)) {
          await sleep(1000);
          continue;
        }
        throw new Error(`Smogon respondió HTTP ${res.status}`);
      }
    });
  }

  /** Toda página de XenForo trae el token CSRF vigente: se guarda para no pedir el formulario en cada búsqueda. */
  private rememberToken(html: string) {
    const token = html.match(TOKEN_RE)?.[1];
    if (token) this.csrfToken = token;
  }

  private extractToken(html: string): string {
    const m = html.match(TOKEN_RE);
    if (!m) {
      if (/just a moment|challenge-platform|cf-chl|turnstile|been blocked|attention required/i.test(html)) {
        throw new Error("Cloudflare está bloqueando el acceso a Smogon desde este servidor (anti-bot)");
      }
      // Incluir el inicio de la página en el error para diagnosticar en producción
      const snippet = html.slice(0, 180).replace(/\s+/g, " ").trim();
      log("error", "smogon-no-token", { page: html.slice(0, 500) });
      throw new Error(`Smogon devolvió una página inesperada: "${snippet}"`);
    }
    return m[1];
  }

  async ensureLogin(): Promise<void> {
    if (this.loggedIn) return;
    return (this.loginPromise ??= this.login().finally(() => {
      this.loginPromise = undefined;
    }));
  }

  private async login(): Promise<void> {
    const loginPage = await this.getHtml(`${BASE}/login/`);
    const token = this.extractToken(loginPage);
    const body = new URLSearchParams({
      login: this.user,
      password: this.pass,
      remember: "1",
      _xfToken: token,
    });
    await this.request(`${BASE}/login/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!this.cookies.has("xf_user") && !this.cookies.has("xf_session")) {
      throw new Error("Login en Smogon falló: revisá SMOGON_USER / SMOGON_PASS en .env");
    }
    this.loggedIn = true;
  }

  /**
   * Busca posts en el foro. El buscador de XenForo tiene anti-flood (~10s entre
   * búsquedas por cuenta), así que las búsquedas de TODOS los usuarios pasan por
   * una cola única: se ejecutan de a una, espaciadas.
   */
  searchPosts(opts: SearchOpts): Promise<SearchHit[]> {
    this.pendingSearches++;
    const run = this.searchQueue.then(() => this.doSearchPosts(opts)).finally(() => this.pendingSearches--);
    this.searchQueue = run.catch(() => {}); // un fallo no debe trabar la cola
    return run;
  }

  private async doSearchPosts(opts: SearchOpts): Promise<SearchHit[]> {
    await this.ensureLogin();

    let renewedToken = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      // Espaciar búsquedas para no chocar con el anti-flood
      const since = Date.now() - this.lastSearchAt;
      if (since < 11000) await sleep(11000 - since);

      // El token de cualquier página ya leída sirve; el formulario solo hace falta la primera vez
      const cachedToken = this.csrfToken;
      const token = cachedToken ?? this.extractToken(await this.getHtml(`${BASE}/search/?type=post`));
      const body = new URLSearchParams({
        _xfToken: token,
        keywords: opts.keywords ?? "",
        "c[users]": opts.users ?? "",
        "c[newer_than]": opts.newerThan ?? "",
        "c[older_than]": opts.olderThan ?? "",
        order: "date",
      });
      if (opts.titleOnly) body.set("c[title_only]", "1");
      if (opts.threadId) body.set("c[thread]", String(opts.threadId));

      const previousSearchAt = this.lastSearchAt;
      this.lastSearchAt = Date.now();
      const res = await this.request(`${BASE}/search/search?type=post`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      const html = await res.text();
      // Token vencido: XenForo rechaza sin buscar (no cuenta para el anti-flood).
      // Se pide uno nuevo con el formulario y se reintenta enseguida, una sola vez.
      if (cachedToken && !renewedToken && SECURITY_ERROR_RE.test(html)) {
        this.csrfToken = null;
        this.lastSearchAt = previousSearchAt;
        renewedToken = true;
        attempt--;
        continue;
      }
      if (!res.ok) throw new Error(`Smogon respondió HTTP ${res.status}`);
      this.rememberToken(html);

      if (/must wait|debe esperar|wait at least/i.test(html)) {
        await sleep(12000);
        continue;
      }
      if (/no results|ningún resultado/i.test(html) && !html.includes("contentRow-title")) {
        return [];
      }
      return this.searchResultPages(html, this.responseUrls.get(res)!, opts.maxPages ?? 20);
    }
    throw new Error("El buscador de Smogon está saturado (anti-flood), probá de nuevo en un minuto");
  }

  /**
   * Resultados de una búsqueda ya hecha (10 por página; ver más páginas no cuenta
   * para el anti-flood). 20 páginas = 200 resultados, el techo del buscador de
   * XenForo. Con paginador se bajan en paralelo; se corta en la primera vacía.
   */
  private async searchResultPages(firstHtml: string, resultUrl: string, maxPages: number): Promise<SearchHit[]> {
    const hits = this.parseSearchResults(firstHtml);
    const pageUrl = (page: number) => `${resultUrl}${resultUrl.includes("?") ? "&" : "?"}page=${page}`;
    const announced = lastPageNumber(parse(firstHtml));
    if (announced > 1) {
      const pages = range(2, Math.min(announced, maxPages));
      const results = new Map<number, SearchHit[]>();
      await mapLimit(pages, PAGE_CONCURRENCY, async (page) => {
        results.set(page, this.parseSearchResults(await this.getHtml(pageUrl(page))));
      });
      for (const page of pages) {
        const more = results.get(page)!;
        if (more.length === 0) break;
        hits.push(...more);
      }
      return hits;
    }
    // Sin paginador: se avanza mientras cada página venga llena
    for (let page = 2; page <= maxPages && hits.length >= 10 * (page - 1); page++) {
      const more = this.parseSearchResults(await this.getHtml(pageUrl(page)));
      if (more.length === 0) break;
      hits.push(...more);
    }
    return hits;
  }

  private parseSearchResults(html: string): SearchHit[] {
    const root = parse(html);
    const rows = root.querySelectorAll(".block-row");
    const hits: SearchHit[] = [];
    for (const row of rows) {
      const link = row.querySelector(".contentRow-title a");
      if (!link) continue;
      // Quitar etiquetas ("Tournament", "LC", ...) pegadas al título
      for (const label of link.querySelectorAll(".label, .label-append")) label.remove();
      const href = link.getAttribute("href") ?? "";
      const { threadId, postId } = idsFromHref(href);
      hits.push({
        title: link.text.trim(),
        postUrl: new URL(href, BASE + "/").href,
        threadId,
        postId,
        author: row.getAttribute("data-author") ?? row.querySelector(".username")?.text.trim() ?? "",
        date: row.querySelector("time")?.getAttribute("datetime") ?? "",
        snippet: row.querySelector(".contentRow-snippet")?.text.trim() ?? "",
      });
    }
    return hits;
  }

  /** Trae el contenido completo de un post puntual (la búsqueda solo da snippets truncados) */
  async fetchPost(postUrl: string): Promise<{ text: string; replayLinks: string[] }> {
    await this.ensureLogin();
    const html = await this.getHtml(postUrl);
    const root = parse(html);
    const postId = postUrl.match(/post-(\d+)/)?.[1];
    let article: HTMLElement | null = null;
    if (postId) {
      article = root.querySelector(`article[data-content="post-${postId}"]`);
    }
    article ??= root.querySelector("article.message--post");
    const wrapper = article?.querySelector(".bbWrapper");
    if (wrapper) for (const s of wrapper.querySelectorAll("script, style")) s.remove();
    return {
      text: wrapper?.structuredText ?? "",
      replayLinks: extractReplayLinks(wrapper?.innerHTML ?? ""),
    };
  }

  /**
   * Lee un thread página por página (sin pasar por el buscador, así evitamos
   * el anti-flood). Con fromPage > 1 lee solo desde esa página en adelante:
   * los scouts repetidos cachean las páginas viejas en la DB.
   */
  async fetchThread(threadId: number, maxPages = 60, fromPage = 1): Promise<ThreadPage> {
    await this.ensureLogin();
    const firstPage = Math.max(1, fromPage);
    const pages = new Map<number, ReturnType<typeof parseThreadPage>>();
    let lastPage = firstPage;
    const read = async (page: number) => {
      const parsed = parseThreadPage(await this.getHtml(`${BASE}/threads/${threadId}/page-${page}`), threadId, page);
      pages.set(page, parsed);
      lastPage = Math.max(lastPage, parsed.lastPage);
    };
    // La primera página dice cuántas hay; el resto se baja en paralelo (con el
    // límite por cuenta). Si el thread creció mientras tanto, se sigue leyendo.
    await read(firstPage);
    const end = () => Math.min(lastPage, firstPage + maxPages - 1);
    for (let next = firstPage + 1; next <= end();) {
      const batch = range(next, end());
      next = end() + 1;
      await mapLimit(batch, PAGE_CONCURRENCY, read);
    }
    const ordered = [...pages.keys()].sort((a, b) => a - b).map((page) => pages.get(page)!);
    return {
      title: ordered.find((page) => page.title)?.title ?? "",
      posts: ordered.flatMap((page) => page.posts),
      lastPage,
    };
  }
}
