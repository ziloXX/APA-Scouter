class RetryableApiError extends Error {}

const RETRYABLE_STATUSES = new Set([408, 502, 503, 504]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const retryDelay = (attempt: number) => 1000 * 2 ** attempt + Math.random() * 500;

function parseJson(text: string, url: string, status: number): Record<string, any> {
  try {
    return JSON.parse(text) as Record<string, any>;
  } catch {
    const message = `Respuesta inválida de ${url} (HTTP ${status})`;
    if (status < 400 || status >= 500) throw new RetryableApiError(message);
    throw new Error(message);
  }
}

/** JSON contra la API propia: POST si hay body, GET si no. Lanza con el mensaje de error del server. */
export async function requestJson<T>(url: string, body?: unknown, retries = 0): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (RETRYABLE_STATUSES.has(res.status)) {
        let serverError: string | undefined;
        try {
          serverError = (JSON.parse(text) as { error?: string })?.error;
        } catch {
          // El proxy (p. ej. Render 502/504) devuelve HTML en lugar de JSON
        }
        throw new RetryableApiError(serverError ?? `Error temporal del servidor (HTTP ${res.status})`);
      }
      const data = parseJson(text, url, res.status);
      if (!res.ok) throw new Error(data?.error ?? `Error en ${url}`);
      return data as T;
    } catch (error) {
      const retryable = error instanceof RetryableApiError || error instanceof TypeError;
      if (!retryable || attempt >= retries) throw error;
      await sleep(retryDelay(attempt));
    }
  }
}

export const dbApi = <T>(path: string, body?: unknown) => requestJson<T>(`/api/db${path}`, body);
export const smogonApi = <T>(path: string, body: unknown) => requestJson<T>(`/api/smogon${path}`, body, 2);
