/** Ejecuta fn sobre cada item con a lo sumo `limit` en curso a la vez. */
export async function mapLimit<T>(items: Iterable<T>, limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  let next = 0;
  const worker = async () => {
    while (next < queue.length) await fn(queue[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}

/**
 * Semáforo: limita cuántas llamadas de `run` corren a la vez, aunque vengan de
 * lugares distintos (ej. todas las descargas de replays de un scout).
 */
export function limiter(limit: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await fn();
    } finally {
      // El turno pasa directo al siguiente en espera: running no cambia
      const wake = waiting.shift();
      if (wake) wake();
      else running--;
    }
  };
}
