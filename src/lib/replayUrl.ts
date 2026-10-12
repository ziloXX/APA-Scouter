/** Separa el código de acceso (replays privadas) del id canónico de la replay. */
export function replayLink(value: string): { slug: string; url: string } | null {
  try {
    const url = new URL(value);
    if (url.hostname !== "replay.pokemonshowdown.com" || !/^https?:$/.test(url.protocol)) return null;
    const slug = url.pathname.slice(1).replace(/\.(?:json|log)$/, "");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*-\d+(?:-[a-zA-Z0-9]+)?$/.test(slug)) return null;
    return { slug, url: `https://replay.pokemonshowdown.com/${slug}${url.search}${url.hash}` };
  } catch {
    return null;
  }
}
