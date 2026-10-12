/**
 * Reporta al server (POST /api/client-error) errores del navegador y scouts que
 * fallan, para verlos en los logs de Render. Nunca interrumpe la app: si el
 * reporte falla, se descarta. Máximo 10 reportes distintos por pestaña.
 */
const MAX_REPORTS = 10;
const sent = new Set<string>();

export function reportError(kind: string, error: unknown, context?: string) {
  const message = error instanceof Error ? error.message : String(error);
  const key = `${kind}:${message}`;
  if (sent.has(key) || sent.size >= MAX_REPORTS) return;
  sent.add(key);
  void fetch("/api/client-error", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind,
      message,
      stack: error instanceof Error ? error.stack : undefined,
      context,
      page: location.pathname + location.hash,
    }),
  }).catch(() => {});
}

/** Excepciones no capturadas y promesas rechazadas sin manejar. */
export function installErrorReporting() {
  window.addEventListener("error", (event) => reportError("uncaught", event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => reportError("unhandled-rejection", event.reason));
}
