/** Fecha de inicio cuando el usuario no pide rango: antes no hay replays de Showdown. */
export const DEFAULT_FROM = "2007-01-01";

/** ¿El slug pertenece a la tier buscada? ("smogtours-gen3lc-942184" o "gen3lc-259...-hash") */
export function slugMatchesFormat(slug: string, format: string): boolean {
  return new RegExp(`(?:^|-)${format}-\\d`).test(slug);
}

/** Apodos de cada generación tal como se usan en el foro ("ADV" = gen3, etc.) */
const GEN_ALIASES: Record<string, string[]> = {
  gen1: ["rby"],
  gen2: ["gsc"],
  gen3: ["adv"],
  gen4: ["dpp", "dp"],
  gen5: ["bw", "bw2"],
  gen6: ["oras", "xy"],
  gen7: ["sm", "usum", "usm"],
  gen8: ["ss", "swsh"],
  gen9: ["sv"],
};

/** IDs normalizados que identifican a la tier: gen3lc -> ["gen3lc", "advlc"] */
export function tierAliases(format: string): string[] {
  const m = format.match(/^(gen\d+)([a-z0-9]+)$/);
  if (!m) return [format];
  const [, gen, tier] = m;
  return [format, ...(GEN_ALIASES[gen] ?? []).map((a) => a + tier)];
}

/**
 * Nombre de la serie/torneo a partir del título del thread, cortando la etapa
 * tenga el formato que tenga: "LCPL XV - Week One" -> "LCPL XV",
 * "ADPL 8 Week 8" -> "ADPL 8", "DPP Cup XII - Round 2" -> "DPP Cup XII".
 */
export function seriesOf(title: string): string {
  const clean = title.replace(/\s*\[[^\]]*(?:tiebreak|won by)[^\]]*\]/gi, "").trim();
  const m = clean.match(
    /^(.*?)\s*(?:[-–—:]\s*)?(?:week|round|semi[ -]*final|quarter[ -]*final|grand[ -]*final|final|playoff|qualifier|pool|tiebreak)\w*\b/i,
  );
  if (m && m[1].trim().length >= 3) {
    return m[1].trim().replace(/\s*[-–—:]\s*$/, "");
  }
  const idx = clean.lastIndexOf(" - ");
  return idx > 0 ? clean.slice(0, idx).trim() : clean;
}

/** Hash estable de evidencia (pairings, bloques, páginas) para detectar cambios entre scouts. */
export async function evidenceKey(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
