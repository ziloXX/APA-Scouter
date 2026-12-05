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

/**
 * El buscador actual de Smogon (<local-date timestamp>) espera c[newer_than]
 * y c[older_than] en segundos Unix; pasar YYYY-MM-DD responde HTTP 404.
 */
export function toSearchTimestamp(date: string | undefined, endOfDay = false): string {
  const raw = date?.trim();
  if (!raw) return "";
  if (/^\d+$/.test(raw)) return raw;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}T${endOfDay ? "23:59:59" : "00:00:00"}Z`
    : raw;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : "";
}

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
/** Prefijo de cookies de XenForo ("xf_" por defecto; Smogon usa "forum_") */
const COOKIE_PREFIX_RE = /data-cookie-prefix="([^"]*)"/;
/** Formulario de búsqueda: XenForo 2.3 lo manda por GET y sin token; 2.2, por POST con token */
const SEARCH_FORM_RE = /<form\b[^>]*\baction="[^"]*\/search\/search"[^>]*>/i;
/** Búsqueda por un usuario que el foro no conoce (Smogon responde 400) */
const UNKNOWN_MEMBER_RE = /members could not be found|no se encontraron los siguientes miembros/i;

/** El nombre de usuario pedido no existe en el foro: no es una falla, no hay posts que buscar. */
export class UnknownSmogonUserError extends Error {
  constructor(public username: string) {
    super(`Smogon no tiene ningún usuario llamado "${username}"`);
  }
}

class UnsafeRedirectError extends Error {}

/** Página de "tenés que iniciar sesión" (Smogon la sirve con 403 a los invitados) */
const LOGGED_OUT_RE = /you aren't logged in|you must be logged-in|debes iniciar sesi[oó]n|class=["']?login-form/i;
/** Respuestas de login fallido de XenForo */
const LOGIN_ERROR_RE =
  /incorrect password|requested user .* could not be found|contraseña incorrecta|too many login attempts/i;
/** Respuesta de XenForo a un token CSRF vencido o inválido */
const SECURITY_ERROR_RE = /security error|security token|página ha expirado|page has expired/i;

/** Páginas simultáneas por cuenta (threads, posts y páginas de resultados). */
const PAGE_CONCURRENCY = 4;
/** Reintentos de una página ante errores temporales (red, 429, 5xx) */
const PAGE_RETRIES = 3;
const retryDelay = (attempt: number) => 1000 * 2 ** attempt + Math.random() * 500;

/** Mensaje de error/aviso visible de una página del foro (sin HTML), para los logs. */
function pageMessage(html: string): string | undefined {
  const root = parse(html);
  const node = root.querySelector(".blockMessage--error") ?? root.querySelector("main h1") ?? root.querySelector("h1");
  return node?.text.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
}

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

/**
 * Posts de una página de thread. El selector clásico de XenForo va primero; los
 * demás cubren variantes del front-end propio de Smogon (otra etiqueta u otra
 * clase para el mismo post). Se descartan los anidados para no duplicar.
 */
const POST_SELECTORS = [
  "article.message--post",
  ".message--post",
  '[data-content^="post-"]',
  "[id^=js-post-]",
  "[id^=post-]",
];
function findPosts(root: HTMLElement): HTMLElement[] {
  for (const selector of POST_SELECTORS) {
    const found = root.querySelectorAll(selector).filter((el) => postBody(el));
    const outer = found.filter((el) => !found.some((other) => other !== el && isInside(el, other)));
    if (outer.length > 0) return outer;
  }
  return [];
}
function isInside(el: HTMLElement, ancestor: HTMLElement): boolean {
  for (let p = el.parentNode; p; p = p.parentNode) if (p === ancestor) return true;
  return false;
}
function postBody(post: HTMLElement): HTMLElement | null {
  return (
    post.querySelector(".bbWrapper") ?? post.querySelector(".message-body") ?? post.querySelector(".message-content")
  );
}
function postIdOf(post: HTMLElement): number | null {
  const raw = post.getAttribute("data-content") ?? post.getAttribute("id") ?? "";
  return Number(raw.match(/post-(\d+)/)?.[1]) || null;
}

let emptyPageLogs = 0;
let emptyPageWindow = 0;
/**
 * Diagnóstico de una página de thread/post sin posts reconocibles: qué página
 * llegó en realidad (título, h1, aviso) y qué estructura tiene, para adaptar los
 * selectores sin poder ver el foro logueado. A lo sumo 3 por minuto.
 */
function logEmptyPage(html: string, what: string) {
  const now = Date.now();
  if (now - emptyPageWindow > 60_000) {
    emptyPageWindow = now;
    emptyPageLogs = 0;
  }
  if (++emptyPageLogs > 3) return;
  const root = parse(html);
  for (const s of root.querySelectorAll("script, style, svg, noscript, .notices, .p-breadcrumbs, #adholder"))
    s.remove();
  const count = (items: string[]) => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 25)
      .map(([k, n]) => `${k}:${n}`);
  };
  const all = root.querySelectorAll("*");
  const content = root.querySelector(".p-body-pageContent") ?? root.querySelector("main") ?? root.querySelector("body");
  log("error", "smogon-empty-page", {
    what,
    length: html.length,
    title: html.match(/<title>([^<]*)/i)?.[1]?.trim(),
    h1: root.querySelector("h1")?.text.replace(/\s+/g, " ").trim().slice(0, 150),
    message: pageMessage(html),
    loggedOut: LOGGED_OUT_RE.test(html),
    customTags: count(all.map((el) => el.rawTagName?.toLowerCase() ?? "").filter((t) => t.includes("-"))),
    postish: count(
      all.flatMap((el) =>
        (el.getAttribute("class") ?? "").split(/\s+/).filter((c) => /message|post|bbwrapper|article|content/i.test(c)),
      ),
    ),
    dataAttrs: count(all.flatMap((el) => Object.keys(el.attributes).filter((a) => a.startsWith("data-")))),
    sample: content?.innerHTML.replace(/\s+/g, " ").trim().slice(0, 2500),
  });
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
  const articles = findPosts(root);
  if (articles.length === 0) {
    logEmptyPage(html, `thread ${threadId}: ${page}`);
    throw new Error(`Smogon devolvió una página vacía del thread ${threadId}: ${page}`);
  }
  const posts: ThreadPost[] = articles.map((a) => {
    const wrapper = postBody(a);
    if (wrapper) for (const s of wrapper.querySelectorAll("script, style, blockquote, .bbCodeBlock--quote")) s.remove();
    return {
      author: a.getAttribute("data-author") ?? a.querySelector(".username")?.text.trim() ?? "",
      postId: postIdOf(a),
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
  private cookiePrefix = "xf_";
  /** Cambia en cada login: evita re-loguear dos veces por la misma sesión vencida */
  private session = 0;
  /** Cómo pide búsquedas el foro (se detecta del formulario; XenForo 2.3 usa GET) */
  private searchMethod: "get" | "post" | null = null;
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
      const [pair, ...attrs] = raw.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      // El foro borra cookies mandándolas vacías o ya vencidas
      const expired = attrs.some((attr) => {
        const [key, val = ""] = attr.trim().split("=");
        if (key.toLowerCase() === "max-age") return Number(val) <= 0;
        if (key.toLowerCase() === "expires") return Date.parse(val) < Date.now();
        return false;
      });
      if (!value || value === "deleted" || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  /** fetch con cookies y seguimiento manual de redirects (para capturar set-cookie) */
  private async request(url: string, init: RequestInit = {}, hops = 0): Promise<Response> {
    const target = new URL(url);
    if (target.origin !== "https://www.smogon.com" || target.username || target.password) {
      throw new UnsafeRedirectError("Smogon intentó redirigir a un destino no permitido");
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

  /**
   * GET de una página, con a lo sumo PAGE_CONCURRENCY por cuenta. Reintenta ante
   * errores temporales (429/5xx/red) con espera creciente, y si la sesión venció
   * (Smogon responde 403 con su pantalla de login) vuelve a loguearse una vez.
   */
  private async getHtml(url: string, { requireLogin = true } = {}): Promise<string> {
    let relogged = false;
    for (let attempt = 0; ; attempt++) {
      const session = this.session;
      let status = 0;
      let html: string | null = null;
      try {
        [status, html] = await this.pageSlot(async () => {
          const res = await this.request(url);
          if (res.ok || res.status === 403) return [res.status, await res.text()] as const;
          await res.body?.cancel();
          return [res.status, null] as const;
        });
      } catch (error) {
        if (error instanceof UnsafeRedirectError || attempt >= PAGE_RETRIES) throw error; // redirect bloqueado o red caída
        await sleep(retryDelay(attempt));
        continue;
      }
      if (html !== null && status === 403 && LOGGED_OUT_RE.test(html)) {
        if (!requireLogin || relogged) throw new Error("Smogon pidió iniciar sesión para ver la página");
        relogged = true;
        // Si otro pedido ya renovó la sesión mientras tanto, alcanza con reintentar
        if (this.session === session) this.loggedIn = false;
        await this.ensureLogin();
        attempt--;
        continue;
      }
      if (html !== null && status !== 403) {
        this.rememberPage(html);
        return html;
      }
      if (attempt < PAGE_RETRIES && (status === 429 || status >= 500)) {
        await sleep(retryDelay(attempt));
        continue;
      }
      throw new Error(`Smogon respondió HTTP ${status}`);
    }
  }

  /**
   * Toda página de XenForo trae el token CSRF vigente (si el foro lo usa), el
   * prefijo de sus cookies y el formulario de búsqueda: se guardan para no pedir
   * el formulario en cada búsqueda.
   */
  private rememberPage(html: string) {
    const token = html.match(TOKEN_RE)?.[1];
    if (token) this.csrfToken = token;
    const prefix = html.match(COOKIE_PREFIX_RE)?.[1];
    if (prefix) this.cookiePrefix = prefix;
    const form = html.match(SEARCH_FORM_RE)?.[0];
    if (form) this.searchMethod = /\bmethod="?post/i.test(form) ? "post" : "get";
  }

  /** Falla con un mensaje útil si la página no es la que se esperaba (anti-bot de Cloudflare, etc.). */
  private unexpectedPage(html: string, what: string): never {
    if (/just a moment|challenge-platform|cf-chl|turnstile|been blocked|attention required/i.test(html)) {
      throw new Error("Cloudflare está bloqueando el acceso a Smogon desde este servidor (anti-bot)");
    }
    // Incluir el inicio de la página en el error para diagnosticar en producción
    const snippet = html.slice(0, 180).replace(/\s+/g, " ").trim();
    log("error", "smogon-unexpected-page", { what, page: html.slice(0, 500) });
    throw new Error(`Smogon devolvió una página inesperada (${what}): "${snippet}"`);
  }

  private extractToken(html: string): string {
    return html.match(TOKEN_RE)?.[1] ?? this.unexpectedPage(html, "sin token CSRF");
  }

  /** Smogon hoy deja la sesión en "smogon_login"; XenForo clásico, en "<prefijo>user" / "<prefijo>session" */
  private hasSessionCookie(): boolean {
    return (
      this.cookies.has("smogon_login") ||
      this.cookies.has(`${this.cookiePrefix}user`) ||
      this.cookies.has(`${this.cookiePrefix}session`)
    );
  }

  async ensureLogin(): Promise<void> {
    if (this.loggedIn) return;
    return (this.loginPromise ??= this.login().finally(() => {
      this.loginPromise = undefined;
    }));
  }

  private async login(): Promise<void> {
    // Sesión nueva: las cookies viejas (vencidas) podrían confundir al foro
    this.cookies.clear();
    this.csrfToken = null;
    const loginPage = await this.getHtml(`${BASE}/login/`, { requireLogin: false });
    if (!/name="?password/i.test(loginPage)) this.unexpectedPage(loginPage, "sin formulario de login");
    // Smogon dejó de mandar token CSRF en el login (XenForo 2.3): se envía solo si está
    const token = loginPage.match(TOKEN_RE)?.[1];
    const body = new URLSearchParams({
      login: this.user,
      password: this.pass,
      remember: "1",
      ...(token ? { _xfToken: token } : {}),
    });
    const res = await this.request(`${BASE}/login/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const html = await res.text();
    // Éxito = el foro ya no muestra el formulario de login y dejó alguna cookie.
    // No se exige un nombre de cookie puntual: Smogon ya lo cambió dos veces
    // (xf_user -> forum_user -> smogon_login) y con credenciales malas no setea ninguna.
    const stillLoggedOut = /class=["']?login-form/i.test(html) || (res.status === 403 && LOGGED_OUT_RE.test(html));
    if (!res.ok || LOGIN_ERROR_RE.test(html) || stillLoggedOut || this.cookies.size === 0) {
      log("error", "smogon-login", {
        user: this.user,
        status: res.status,
        url: this.responseUrls.get(res),
        cookies: [...this.cookies.keys()],
        sessionCookie: this.hasSessionCookie(),
        stillLoggedOut,
        title: html.match(/<title>([^<]*)/i)?.[1]?.trim(),
        message: pageMessage(html),
      });
      throw new Error(`Login en Smogon falló (HTTP ${res.status}): ${pageMessage(html) ?? "revisá SMOGON_ACCOUNTS"}`);
    }
    this.rememberPage(html);
    this.session++;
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
    let relogged = false;
    let failures = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      // Espaciar búsquedas para no chocar con el anti-flood
      const since = Date.now() - this.lastSearchAt;
      if (since < 11000) await sleep(11000 - since);

      const params = new URLSearchParams({
        keywords: opts.keywords ?? "",
        "c[users]": opts.users ?? "",
        order: "date",
      });
      const newerThan = toSearchTimestamp(opts.newerThan, false);
      const olderThan = toSearchTimestamp(opts.olderThan, true);
      if (newerThan) params.set("c[newer_than]", newerThan);
      if (olderThan) params.set("c[older_than]", olderThan);
      if (opts.titleOnly) params.set("c[title_only]", "1");
      if (opts.threadId) params.set("c[thread]", String(opts.threadId));

      // XenForo 2.3 (Smogon hoy) busca por GET sin token; el POST con token
      // queda para foros 2.2 o si el GET es rechazado por seguridad
      const usePost = this.searchMethod === "post";
      const cachedToken = usePost ? this.csrfToken : null;
      const previousSearchAt = this.lastSearchAt;
      this.lastSearchAt = Date.now();
      let res: Response;
      let html: string;
      try {
        if (usePost) {
          // El token de cualquier página ya leída sirve; el formulario solo hace falta la primera vez
          const token = cachedToken ?? this.extractToken(await this.getHtml(`${BASE}/search/?type=post`));
          params.set("_xfToken", token);
          res = await this.request(`${BASE}/search/search?type=post`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: params.toString(),
          });
        } else {
          res = await this.request(`${BASE}/search/search?type=post&${params}`);
        }
        html = await res.text();
      } catch (error) {
        // Red caída o timeout (incluido el relay): se reintenta con la misma cola
        if (++failures > 2) throw error;
        await sleep(retryDelay(failures));
        continue;
      }

      if (SECURITY_ERROR_RE.test(html) && !renewedToken) {
        // Token vencido o el foro volvió a pedir POST: XenForo rechaza sin buscar
        // (no cuenta para el anti-flood). Se reintenta enseguida, una sola vez.
        this.csrfToken = null;
        if (!usePost) this.searchMethod = "post";
        this.lastSearchAt = previousSearchAt;
        renewedToken = true;
        attempt--;
        continue;
      }
      if (res.status === 403 && LOGGED_OUT_RE.test(html) && !relogged) {
        // Sesión vencida: se loguea de nuevo y se repite la búsqueda
        relogged = true;
        this.loggedIn = false;
        await this.ensureLogin();
        this.lastSearchAt = previousSearchAt;
        attempt--;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        if (++failures > 2) throw new Error(`Smogon respondió HTTP ${res.status}`);
        await sleep(retryDelay(failures));
        continue;
      }
      if (res.status === 400 && UNKNOWN_MEMBER_RE.test(html)) throw new UnknownSmogonUserError(opts.users ?? "");
      if (!res.ok) {
        const message = pageMessage(html);
        throw new Error(`Smogon respondió HTTP ${res.status}${message ? `: ${message}` : ""}`);
      }
      this.rememberPage(html);

      if (/must wait|debe esperar|wait at least/i.test(html)) {
        await sleep(12000);
        continue;
      }
      if (!html.includes("contentRow-title")) {
        if (/no results|ningún resultado|no se encontraron/i.test(html)) return [];
        // Ni resultados ni "sin resultados": página rara (login, anti-bot, error)
        this.unexpectedPage(html, "búsqueda");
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
    const posts = findPosts(root);
    if (postId) article = posts.find((post) => String(postIdOf(post)) === postId) ?? null;
    article ??= posts[0] ?? null;
    if (!article) logEmptyPage(html, `post ${postUrl}`);
    const wrapper = article ? postBody(article) : null;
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
