import { parse, type HTMLElement } from "node-html-parser";
import { replayLink } from "../src/lib/replayUrl";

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

export interface SearchHit {
  title: string;
  postUrl: string;
  threadId: number | null;
  postId: number | null;
  author: string;
  date: string;
  snippet: string;
}

export interface SearchOpts {
  keywords?: string;
  users?: string;
  threadId?: number;
  newerThan?: string;
  olderThan?: string;
  titleOnly?: boolean;
  maxPages?: number;
}

export interface ThreadPost {
  author: string;
  postId: number | null;
  page: number;
  text: string;
  replayLinks: string[];
  mentions?: string[];
  evidenceText?: string;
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

/** Retain result bolding and link boundaries without exposing arbitrary forum HTML. */
function evidenceText(html: string): string {
  const root = parse(html);
  for (const a of root.querySelectorAll("a[href]")) {
    const link = replayLink(a.getAttribute("href") ?? "");
    if (link) a.set_content(link.url);
  }
  for (const b of root.querySelectorAll("b, strong")) b.set_content(`**${b.innerHTML}**`);
  return root.structuredText;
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

  constructor(private user: string, private pass: string) {}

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
    const fetchUrl = RELAY_URL
      ? url.replace(/^https:\/\/www\.smogon\.com/, RELAY_URL)
      : url;
    const res = await fetch(fetchUrl, {
      ...init,
      signal: AbortSignal.timeout(30_000),
      redirect: "manual",
      headers: {
        // Headers de navegador real: Cloudflare desconfía de fetch pelado desde datacenters
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "accept-language": "en-US,en;q=0.9,es;q=0.8",
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "same-origin",
        cookie: this.cookieHeader(),
        ...(RELAY_URL ? { "x-relay-key": RELAY_KEY } : {}),
        ...(init.headers ?? {}),
      },
    });
    this.responseUrls.set(res, url); // Response.url points to the relay when one is configured.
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

  private async getHtml(url: string): Promise<string> {
    const res = await this.request(url);
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Smogon respondió HTTP ${res.status}`);
    }
    return res.text();
  }

  private extractToken(html: string): string {
    const m = html.match(/name="_xfToken"\s+value="([^"]+)"/);
    if (!m) {
      if (/just a moment|challenge-platform|cf-chl|turnstile|been blocked|attention required/i.test(html)) {
        throw new Error(
          "Cloudflare está bloqueando el acceso a Smogon desde este servidor (anti-bot)"
        );
      }
      // Incluir el inicio de la página en el error para diagnosticar en producción
      const snippet = html.slice(0, 180).replace(/\s+/g, " ").trim();
      console.error("[smogon] página sin token CSRF:", html.slice(0, 500));
      throw new Error(`Smogon devolvió una página inesperada: "${snippet}"`);
    }
    return m[1];
  }

  async ensureLogin(): Promise<void> {
    if (this.loggedIn) return;
    return this.loginPromise ??= this.login().finally(() => { this.loginPromise = undefined; });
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
    const run = this.searchQueue
      .then(() => this.doSearchPosts(opts))
      .finally(() => this.pendingSearches--);
    this.searchQueue = run.catch(() => {}); // un fallo no debe trabar la cola
    return run;
  }

  private async doSearchPosts(opts: SearchOpts): Promise<SearchHit[]> {
    await this.ensureLogin();

    for (let attempt = 0; attempt < 4; attempt++) {
      // Espaciar búsquedas para no chocar con el anti-flood
      const since = Date.now() - this.lastSearchAt;
      if (since < 11000) await sleep(11000 - since);

      const formPage = await this.getHtml(`${BASE}/search/?type=post`);
      const token = this.extractToken(formPage);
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

      this.lastSearchAt = Date.now();
      const res = await this.request(`${BASE}/search/search?type=post`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`Smogon respondió HTTP ${res.status}`);
      }
      const html = await res.text();

      if (/must wait|debe esperar|wait at least/i.test(html)) {
        await sleep(12000);
        continue;
      }
      if (/no results|ningún resultado/i.test(html) && !html.includes("contentRow-title")) {
        return [];
      }

      const hits = this.parseSearchResults(html);
      // Paginación de resultados (10 por página; ver una página ya buscada no
      // cuenta para el anti-flood). Cortamos cuando una página viene vacía.
      // 20 páginas = 200 resultados, que es el techo del propio buscador de XenForo.
      const maxPages = opts.maxPages ?? 20;
      const resultUrl = this.responseUrls.get(res)!;
      for (let p = 2; p <= maxPages && hits.length >= 10 * (p - 1); p++) {
        const pageHtml = await this.getHtml(
          `${resultUrl}${resultUrl.includes("?") ? "&" : "?"}page=${p}`
        );
        const more = this.parseSearchResults(pageHtml);
        if (more.length === 0) break;
        hits.push(...more);
      }
      return hits;
    }
    throw new Error("El buscador de Smogon está saturado (anti-flood), probá de nuevo en un minuto");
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
        author:
          row.getAttribute("data-author") ??
          row.querySelector(".username")?.text.trim() ??
          "",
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
  async fetchThread(threadId: number, maxPages = 60, fromPage = 1): Promise<{
    title: string;
    posts: ThreadPost[];
    lastPage: number;
  }> {
    await this.ensureLogin();
    let title = "";
    const posts: ThreadPost[] = [];
    let lastPage = Math.max(1, fromPage);

    const firstPage = Math.max(1, fromPage);
    for (let page = firstPage; page < firstPage + maxPages && page <= lastPage; page++) {
      const html = await this.getHtml(`${BASE}/threads/${threadId}/page-${page}`);
      const root = parse(html);
      if (!title) {
        const h1 = root.querySelector("h1.p-title-value");
        if (h1) {
          for (const label of h1.querySelectorAll(".label, .label-append")) label.remove();
          title = h1.text.trim();
        }
      }

      for (const nav of root.querySelectorAll(".pageNav-page")) {
        const n = Number(nav.text.trim());
        if (!isNaN(n) && n > lastPage) lastPage = n;
      }

      const articles = root.querySelectorAll("article.message--post");
      if (articles.length === 0) {
        throw new Error(`Smogon devolvió una página vacía del thread ${threadId}: ${page}`);
      }
      for (const a of articles) {
        const wrapper = a.querySelector(".bbWrapper");
        if (wrapper) for (const s of wrapper.querySelectorAll("script, style, blockquote, .bbCodeBlock--quote")) s.remove();
        posts.push({
          author: a.getAttribute("data-author") ?? "",
          postId: Number(a.getAttribute("data-content")?.replace("post-", "")) || null,
          page,
          text: wrapper?.structuredText ?? "",
          evidenceText: evidenceText(wrapper?.innerHTML ?? ""),
          mentions: wrapper?.querySelectorAll('a.username[data-user-id]')
            .map((a) => a.text.trim().replace(/^@/, "")) ?? [],
          replayLinks: extractReplayLinks(wrapper?.innerHTML ?? ""),
        });
      }
      if (page >= lastPage) break;
      await sleep(250); // ser amables con Smogon
    }
    return { title, posts, lastPage };
  }
}
