import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Account, DiscordProfile, ScouterDb } from "./db";
import { HttpError, json, readJson, requireText } from "./http";
import { log } from "./log";
import {
  ADMIN_ACTIONS,
  type AccountStatus,
  type AdminAction,
  type MeResponse,
  type PublicAccount,
} from "../src/lib/account";

/**
 * Cuentas del Scouter: login con Discord (OAuth2 authorization code), sesiones
 * en cookie HttpOnly guardadas como hash en la DB, aprobación manual por admins.
 * La extensión APACalc no tiene la cookie: lee el banco de equipos con una clave
 * propia de la cuenta (también como hash), que se corta al bloquearla.
 *
 * Variables de entorno: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL
 * (origen público, p. ej. https://apa-scouter.onrender.com), ADMIN_DISCORD_IDS
 * (ids de Discord separados por coma: siempre aprobados y admin) y AUTH_DISABLED
 * (true = API abierta, solo para desarrollo y benchmarks).
 */
export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  publicUrl: string;
  fixedAdmins: Set<string>;
  disabled: boolean;
  /** Relay de Cloudflare (worker/smogon-relay.js) para cuando Discord limita la IP de Render */
  relayUrl: string;
  relayKey: string;
}

export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig {
  return {
    clientId: env.DISCORD_CLIENT_ID?.trim() ?? "",
    clientSecret: env.DISCORD_CLIENT_SECRET?.trim() ?? "",
    publicUrl: (env.PUBLIC_URL?.trim() ?? "").replace(/\/+$/, ""),
    fixedAdmins: new Set(
      (env.ADMIN_DISCORD_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
    disabled: env.AUTH_DISABLED === "true",
    // Igual que server/smogon.ts: se tolera la URL cargada sin esquema
    relayUrl: (env.SMOGON_RELAY_URL?.trim() ?? "").replace(/\/+$/, "").replace(/^(?!https?:\/\/)(?=.)/, "https://"),
    relayKey: env.SMOGON_RELAY_KEY?.trim() ?? "",
  };
}

export function authSummary(config: AuthConfig): string {
  if (config.disabled) return "SIN login: AUTH_DISABLED=true deja la API abierta";
  if (!config.clientId || !config.clientSecret || !config.publicUrl) {
    return "login con Discord SIN configurar: la API rechaza todo hasta cargar DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET y PUBLIC_URL";
  }
  return `login con Discord, ${config.fixedAdmins.size} admin(s) fijo(s)`;
}

const DISCORD = "https://discord.com";
const SESSION_COOKIE = "apa_session";
const STATE_COOKIE = "apa_oauth_state";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const STATE_MS = 10 * 60 * 1000;
// Cada scout hace cientos de llamadas a la API: la sesión se valida contra la
// DB como mucho una vez por minuto. Los cambios del panel vacían el cache.
const SESSION_CACHE_MS = 60 * 1000;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Única ruta que acepta la clave de APACalc (Authorization: Bearer) en lugar de la cookie de sesión. */
const BANK_PREFIX = "/api/bank/";
/** La página del Scouter crea aquí la clave y se la pasa a la extensión (ver src/lib/calcLink.ts). */
const CALC_TOKEN_PATH = "/api/calc/token";

/** Cuenta aprobada que hizo cada request que pasó el gate (para atribuir scouts y limitar por usuario). */
const requestAccounts = new WeakMap<IncomingMessage, Account>();
export const requestAccount = (req: IncomingMessage): Account | undefined => requestAccounts.get(req);

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of req.headers.cookie?.split(";") ?? []) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      /* cookie ajena mal codificada: se ignora */
    }
  }
  return out;
}

function avatarUrl(account: Pick<Account, "id" | "avatar">): string {
  if (account.avatar) return `https://cdn.discordapp.com/avatars/${account.id}/${account.avatar}.png?size=64`;
  // Avatar por defecto de Discord para cuentas sin foto (usernames nuevos)
  const index = /^\d+$/.test(account.id) ? Number((BigInt(account.id) >> BigInt(22)) % BigInt(6)) : 0;
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function redirect(res: ServerResponse, location: string, cookies: string[] = []) {
  res.statusCode = 302;
  res.setHeader("location", location);
  res.setHeader("cache-control", "no-store");
  if (cookies.length) res.setHeader("set-cookie", cookies);
  res.end();
}

/** Las mutaciones solo se aceptan desde el propio sitio (además de SameSite y el preflight de JSON). */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function createAuth(config: AuthConfig, getDb: () => Promise<ScouterDb>, fetchImpl: typeof fetch = fetch) {
  const configured = Boolean(config.clientId && config.clientSecret && config.publicUrl);
  const secure = config.publicUrl.startsWith("https://");
  const redirectUri = `${config.publicUrl}/auth/discord/callback`;
  const sessionCache = new Map<string, { account: Account | null; until: number }>();

  const cookie = (name: string, value: string, maxAgeMs: number, path = "/") =>
    `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;

  const toPublic = (account: Account): PublicAccount => ({
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    avatarUrl: avatarUrl(account),
    status: account.status,
    isAdmin: account.isAdmin,
    fixedAdmin: config.fixedAdmins.has(account.id),
    createdAt: account.createdAt,
    lastLoginAt: account.lastLoginAt,
    reviewedBy: account.reviewedBy,
    reviewedAt: account.reviewedAt,
  });

  async function currentSession(req: IncomingMessage): Promise<{ account: Account | null; tokenHash: string | null }> {
    const token = readCookies(req)[SESSION_COOKIE];
    if (!token) return { account: null, tokenHash: null };
    const tokenHash = sha256(token);
    const cached = sessionCache.get(tokenHash);
    if (cached && cached.until > Date.now()) return { account: cached.account, tokenHash };
    const account = await (await getDb()).getSessionAccount(tokenHash);
    if (sessionCache.size > 5000) sessionCache.clear(); // higiene de memoria
    sessionCache.set(tokenHash, { account, until: Date.now() + SESSION_CACHE_MS });
    return { account, tokenHash };
  }

  /** Cuenta dueña de la clave de APACalc del pedido; comparte el cache (y su vaciado) con las sesiones. */
  async function calcTokenAccount(req: IncomingMessage): Promise<Account | null> {
    const token = /^Bearer ([\w-]{20,200})$/.exec(req.headers.authorization ?? "")?.[1];
    if (!token) return null;
    const key = `calc:${sha256(token)}`;
    const cached = sessionCache.get(key);
    if (cached && cached.until > Date.now()) return cached.account;
    const account = await (await getDb()).getCalcTokenAccount(key.slice("calc:".length));
    if (sessionCache.size > 5000) sessionCache.clear();
    sessionCache.set(key, { account, until: Date.now() + SESSION_CACHE_MS });
    return account;
  }

  /** Clave nueva para la extensión, solo pedida desde la página del Scouter con la sesión iniciada. */
  async function createCalcToken(req: IncomingMessage, res: ServerResponse, account: Account) {
    await readJson(req, 1024);
    if (!sameOrigin(req)) return json(res, 403, { error: "Origen no permitido" });
    const token = randomBytes(32).toString("base64url");
    await (await getDb()).createCalcToken(sha256(token), account.id);
    // Puede haber borrado la clave más vieja de la cuenta: que no siga valiendo desde el cache
    for (const key of sessionCache.keys()) if (key.startsWith("calc:")) sessionCache.delete(key);
    return json(res, 200, { token });
  }

  /**
   * Discord limita (429) las IPs compartidas de Render. Ante un 429 se reintenta
   * por el relay de Cloudflare si está configurado; si no, una vez tras una
   * espera corta. El código OAuth no se gastó: un 429 lo rechaza antes de usarlo.
   */
  async function discordFetch(path: string, init: RequestInit): Promise<Response> {
    const direct = await fetchImpl(`${DISCORD}${path}`, init);
    if (direct.status !== 429) return direct;
    const detail = (await direct.text().catch(() => "")).slice(0, 200).replace(/\s+/g, " ");
    log("warn", "discord-429", { path, detail });
    if (config.relayUrl && config.relayKey) {
      const headers = new Headers(init.headers);
      headers.set("x-relay-key", config.relayKey);
      headers.set("x-relay-host", "discord");
      return fetchImpl(`${config.relayUrl}${path}`, { ...init, headers });
    }
    const wait = Number(direct.headers.get("retry-after"));
    if (!(wait > 0 && wait <= 5)) return new Response(detail, { status: 429 });
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return fetchImpl(`${DISCORD}${path}`, init);
  }

  async function fetchDiscordProfile(code: string): Promise<DiscordProfile> {
    const tokenRes = await discordFetch("/api/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    });
    if (!tokenRes.ok) throw new Error(`Discord rechazó el código (${tokenRes.status})`);
    const { access_token: accessToken } = (await tokenRes.json()) as { access_token?: unknown };
    if (typeof accessToken !== "string") throw new Error("Discord no devolvió access_token");

    const meRes = await discordFetch("/api/users/@me", { headers: { authorization: `Bearer ${accessToken}` } });
    if (!meRes.ok) throw new Error(`Discord no devolvió el perfil (${meRes.status})`);
    const me = (await meRes.json()) as Record<string, unknown>;
    if (typeof me.id !== "string" || !/^\d{5,25}$/.test(me.id) || typeof me.username !== "string") {
      throw new Error("Perfil de Discord inválido");
    }
    return {
      id: me.id,
      username: me.username.slice(0, 64),
      displayName: typeof me.global_name === "string" ? me.global_name.slice(0, 64) : null,
      avatar: typeof me.avatar === "string" && /^[a-z0-9_]{1,64}$/i.test(me.avatar) ? me.avatar : null,
    };
  }

  function login(res: ServerResponse) {
    const state = randomBytes(24).toString("base64url");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: config.clientId,
      scope: "identify",
      redirect_uri: redirectUri,
      state,
      prompt: "none",
    });
    return redirect(res, `${DISCORD}/oauth2/authorize?${params}`, [cookie(STATE_COOKIE, state, STATE_MS, "/auth")]);
  }

  async function callback(req: IncomingMessage, res: ServerResponse) {
    const params = new URL(req.url ?? "/", "http://localhost").searchParams;
    const code = params.get("code");
    const state = params.get("state");
    const expected = readCookies(req)[STATE_COOKIE];
    const clearState = cookie(STATE_COOKIE, "", 0, "/auth");
    if (!code || !state || !expected || !safeEqual(state, expected)) {
      return redirect(res, params.get("error") === "access_denied" ? "/?login=cancelled" : "/?login=error", [
        clearState,
      ]);
    }
    let profile: DiscordProfile;
    try {
      profile = await fetchDiscordProfile(code);
    } catch (error) {
      log("error", "discord-login", { error });
      return redirect(res, "/?login=error", [clearState]);
    }
    const db = await getDb();
    await db.upsertAccount(profile, config.fixedAdmins.has(profile.id));
    const token = randomBytes(32).toString("base64url");
    await db.createSession(sha256(token), profile.id, Date.now() + SESSION_MS);
    return redirect(res, "/", [clearState, cookie(SESSION_COOKIE, token, SESSION_MS)]);
  }

  async function adminUpdate(req: IncomingMessage, res: ServerResponse, admin: Account) {
    if (!sameOrigin(req)) return json(res, 403, { error: "Origen no permitido" });
    const body = await readJson(req, 4096);
    requireText(body.id, "id", 32);
    const action = body.action as AdminAction;
    if (!ADMIN_ACTIONS.includes(action)) throw new HttpError(400, "Acción inválida");

    const db = await getDb();
    const target = await db.getAccount(body.id);
    if (!target) return json(res, 404, { error: "Usuario no encontrado" });
    const demotes = action === "block" || action === "remove-admin";
    if (demotes && target.id === admin.id) {
      return json(res, 400, { error: "No podés quitarte el acceso ni el admin a vos mismo" });
    }
    if (demotes && config.fixedAdmins.has(target.id)) {
      return json(res, 400, { error: "Es admin fijo (ADMIN_DISCORD_IDS): se cambia desde las variables del server" });
    }

    const next: { status: AccountStatus; isAdmin: boolean } =
      action === "approve"
        ? { status: "approved", isAdmin: target.isAdmin }
        : action === "make-admin"
          ? { status: "approved", isAdmin: true }
          : action === "remove-admin"
            ? { status: target.status, isAdmin: false }
            : { status: "blocked", isAdmin: false };
    const updated = await db.updateAccount(target.id, next, admin.id);
    sessionCache.clear(); // el cambio rige en la próxima llamada, no en un minuto
    return json(res, 200, { user: toPublic(updated!) });
  }

  /**
   * Atiende /auth/*, /api/me, /api/admin/* y /api/calc/token, y protege el resto de
   * /api/* y /showdown-replays/*. /api/bank/* acepta además la clave de APACalc.
   * Devuelve true si ya respondió; false para seguir.
   */
  return async function authGate(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const path = (req.url ?? "/").split("?")[0];
    const isAuth = path === "/auth" || path.startsWith("/auth/");
    const isApi = path.startsWith("/api/") || path.startsWith("/showdown-replays/");
    if (!isAuth && !isApi) return false;

    try {
      if (config.disabled) {
        if (path === "/api/me") {
          await json(res, 200, { user: null, authDisabled: true, loginConfigured: false } satisfies MeResponse);
          return true;
        }
        if (isAuth) {
          redirect(res, "/");
          return true;
        }
        if (path.startsWith("/api/admin/")) {
          await json(res, 404, { error: "Login desactivado" });
          return true;
        }
        if (path === CALC_TOKEN_PATH) {
          // Sin login el banco ya está abierto: cualquier clave sirve para probar la extensión en local
          await json(res, 200, { token: "auth-disabled-local-token" });
          return true;
        }
        return false;
      }

      if (path === "/auth/discord" && req.method === "GET") {
        if (!configured) {
          res.statusCode = 503;
          res.setHeader("content-type", "text/plain; charset=utf-8");
          res.end("El login con Discord todavía no está configurado en el servidor.");
        } else {
          login(res);
        }
        return true;
      }
      if (path === "/auth/discord/callback" && req.method === "GET" && configured) {
        await callback(req, res);
        return true;
      }

      const session = await currentSession(req);
      const { tokenHash } = session;
      const account = session.account ?? (path.startsWith(BANK_PREFIX) ? await calcTokenAccount(req) : null);

      if (path === "/auth/logout") {
        await readJson(req, 1024);
        if (!sameOrigin(req)) {
          await json(res, 403, { error: "Origen no permitido" });
          return true;
        }
        if (tokenHash) {
          await (await getDb()).deleteSession(tokenHash);
          sessionCache.delete(tokenHash);
        }
        res.setHeader("set-cookie", cookie(SESSION_COOKIE, "", 0));
        await json(res, 200, { ok: true });
        return true;
      }
      if (isAuth) {
        await json(res, 404, { error: "Endpoint desconocido" });
        return true;
      }

      if (path === "/api/me") {
        const isAdmin = account?.status === "approved" && account.isAdmin;
        await json(res, 200, {
          user: account ? toPublic(account) : null,
          authDisabled: false,
          loginConfigured: configured,
          ...(isAdmin
            ? { pendingCount: (await (await getDb()).listAccounts()).filter((u) => u.status === "pending").length }
            : {}),
        } satisfies MeResponse);
        return true;
      }

      if (!account) {
        await json(res, 401, { error: "Iniciá sesión para usar el Scouter" });
        return true;
      }
      if (account.status !== "approved") {
        await json(res, 403, {
          error:
            account.status === "blocked"
              ? "Tu acceso al Scouter fue revocado"
              : "Tu cuenta espera la aprobación de un admin",
        });
        return true;
      }

      if (path.startsWith("/api/admin/")) {
        if (!account.isAdmin) {
          await json(res, 403, { error: "Solo para admins" });
          return true;
        }
        if (path === "/api/admin/users" && req.method === "GET") {
          const users = await (await getDb()).listAccounts();
          await json(res, 200, { users: users.map(toPublic) });
          return true;
        }
        if (path === "/api/admin/users/update") {
          await adminUpdate(req, res, account);
          return true;
        }
        await json(res, 404, { error: "Endpoint desconocido" });
        return true;
      }
      if (path === CALC_TOKEN_PATH) {
        await createCalcToken(req, res, account);
        return true;
      }
      requestAccounts.set(req, account);
      return false; // aprobado: sigue al endpoint pedido
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 405) res.setHeader("allow", "POST");
        await json(res, e.status, { error: e.message });
        return true;
      }
      log("error", "auth", { path, error: e });
      await json(res, 500, { error: "No se pudo verificar la sesión. Probá de nuevo en unos minutos." });
      return true;
    }
  };
}

export type AuthGate = ReturnType<typeof createAuth>;
