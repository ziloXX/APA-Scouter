/** Evento que dispara el front cuando el server rechaza la sesión a mitad de uso. */
export const ACCESS_LOST_EVENT = "apa:access-lost";

/**
 * La sesión viaja sola en la cookie HttpOnly. Este wrapper solo avisa cuando
 * nuestra propia API responde 401/403 (sesión vencida, cuenta bloqueada), para
 * que la app vuelva a consultar /api/me. Nunca toca pedidos a otros orígenes.
 */
export function createAuthFetch(original: typeof fetch, origin: string, onAccessLost: () => void): typeof fetch {
  return async (input, init) => {
    const response = await original(input, init);
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, origin);
    const ownApi =
      url.origin === origin && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/showdown-replays/"));
    if (ownApi && url.pathname !== "/api/me" && (response.status === 401 || response.status === 403)) onAccessLost();
    return response;
  };
}
