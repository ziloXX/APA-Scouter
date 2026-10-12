/** JSON contra la API propia: POST si hay body, GET si no. Lanza con el mensaje de error del server. */
export async function requestJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Error en ${url}`);
  return data as T;
}

export const dbApi = <T>(path: string, body?: unknown) => requestJson<T>(`/api/db${path}`, body);
export const smogonApi = <T>(path: string, body: unknown) => requestJson<T>(`/api/smogon${path}`, body);
