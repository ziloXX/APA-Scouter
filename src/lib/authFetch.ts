/** Attach the community key only to our own API, preserving Headers/Request inputs. */
export function createAuthFetch(original: typeof fetch, origin: string, getKey: () => string): typeof fetch {
  return (input, init = {}) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, origin);
    if (url.origin !== origin || !(url.pathname.startsWith("/api/") || url.pathname.startsWith("/showdown-replays/"))) {
      return original(input, init);
    }
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("x-apa-key", getKey());
    return original(input, { ...init, headers });
  };
}
