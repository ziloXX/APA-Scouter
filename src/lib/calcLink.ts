import { requestJson } from "./apiClient";

/**
 * Vinculación con APACalc (la extensión de Showdown). La extensión no tiene la
 * cookie de sesión del Scouter, así que lee el banco de equipos con una clave
 * propia de la cuenta. Su content script en esta página la pide por
 * postMessage y la página, que sí tiene la sesión, la crea y se la devuelve:
 *
 *   extensión → página: { source: "apacalc", type: "link-request" }
 *   página → extensión: { source: "apa-scouter", type: "link-token", token }
 *                       { source: "apa-scouter", type: "link-error", error }
 *
 * Al montarse (cuenta aprobada) la página avisa { source: "apa-scouter", type: "ready" }
 * por si el content script cargó antes que la sesión.
 */
export function listenForCalcLink(win: Window = window): () => void {
  let busy = false;
  const reply = (message: Record<string, string>) =>
    win.postMessage({ source: "apa-scouter", ...message }, win.location.origin);

  const onMessage = async (event: MessageEvent) => {
    // Solo mensajes de esta misma pestaña (el content script comparte la ventana)
    if (event.source !== win || event.origin !== win.location.origin) return;
    const data = event.data;
    if (!data || data.source !== "apacalc" || data.type !== "link-request" || busy) return;
    busy = true;
    try {
      const { token } = await requestJson<{ token: string }>("/api/calc/token", {});
      reply({ type: "link-token", token });
    } catch (error) {
      reply({ type: "link-error", error: error instanceof Error ? error.message : "No se pudo crear la clave" });
    } finally {
      busy = false;
    }
  };

  win.addEventListener("message", onMessage);
  reply({ type: "ready" });
  return () => win.removeEventListener("message", onMessage);
}
