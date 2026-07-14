/**
 * Relay hacia www.smogon.com para APA Scouter.
 * Se despliega como Cloudflare Worker (gratis): el servidor de Render le pega a
 * este worker y el worker reenvía a Smogon desde IPs de Cloudflare (que no
 * están bloqueadas, a diferencia de las de Render).
 *
 * Configurar en el Worker una variable de entorno RELAY_KEY con el mismo valor
 * que SMOGON_RELAY_KEY en Render: solo nuestro servidor puede usarlo.
 */
export default {
  async fetch(request, env) {
    if (request.headers.get("x-relay-key") !== env.RELAY_KEY) {
      return new Response("forbidden", { status: 403 });
    }

    const url = new URL(request.url);
    const target = "https://www.smogon.com" + url.pathname + url.search;

    const headers = new Headers();
    for (const h of [
      "user-agent",
      "accept",
      "accept-language",
      "content-type",
      "cookie",
      "sec-fetch-dest",
      "sec-fetch-mode",
      "sec-fetch-site",
    ]) {
      const v = request.headers.get(h);
      if (v) headers.set(h, v);
    }

    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body:
        request.method === "GET" || request.method === "HEAD"
          ? undefined
          : await request.arrayBuffer(),
      redirect: "manual", // el servidor maneja los redirects (necesita las cookies de cada salto)
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: upstream.headers,
    });
  },
};
