/**
 * Caché en memoria con vencimiento y tope de entradas (sale la más vieja).
 * Dos pedidos iguales simultáneos comparten la misma promesa; los errores no se
 * guardan, así el próximo pedido reintenta.
 */
export function ttlCache<T>(ttlMs: number, maxEntries: number, now: () => number = Date.now) {
  const entries = new Map<string, { until: number; value: Promise<T> }>();
  return async function cached(key: string, load: () => Promise<T>): Promise<T> {
    const hit = entries.get(key);
    if (hit && hit.until > now()) return hit.value;
    if (hit) entries.delete(key);
    const value = load();
    entries.set(key, { until: now() + ttlMs, value });
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}
