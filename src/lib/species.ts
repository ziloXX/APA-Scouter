import { toId } from "./normalize";

/**
 * Normaliza formas exclusivas de batalla (Mega, Tera de Ogerpon/Terapagos, Zen, etc.)
 * y variantes estrictamente cosméticas, sin colapsar formas competitivas (Rotom, máscaras, regionales).
 */
export function normalizeBattleForm(species: string): string {
  if (toId(species) === "ogerpontealtera") return species.slice(0, 7);
  return species
    .replace(/-(?:Mega(?:-[XY])?|Primal|Ultra|Tera)$/i, "")
    .replace(/^(Terapagos)-(?:Terastal|Stellar)$/i, "$1")
    .replace(/^(Palafin)-Hero$/i, "$1")
    .replace(/^(Aegislash)-Blade$/i, "$1")
    .replace(/^(Wishiwashi)-School$/i, "$1")
    .replace(/^(Zygarde)-Complete$/i, "$1")
    .replace(/^(Darmanitan(?:-Galar)?)-Zen$/i, "$1")
    .replace(/^(Eiscue)-Noice$/i, "$1")
    .replace(/^(Mimikyu)-Busted$/i, "$1")
    .replace(/^(Minior)-Meteor$/i, "$1")
    .replace(/^(Morpeko)-Hangry$/i, "$1")
    .replace(/^(Greninja)-Ash$/i, "$1")
    .replace(/^(Gastrodon|Shellos)-East$/i, "$1")
    .replace(/^(Sinistcha)-Masterpiece$/i, "$1")
    .replace(/^(Polteageist)-Antique$/i, "$1")
    .replace(/^(Maushold)-Four$/i, "$1")
    .replace(/^(Dudunsparce)-Three-Segment$/i, "$1")
    .replace(/^(Tatsugiri)-(?:Droopy|Stretchy)$/i, "$1")
    .replace(/^(Squawkabilly)-(?:Blue|Yellow|White)$/i, "$1")
    .replace(/^(Basculin)-Blue-Striped$/i, "$1");
}

export const isWildcardSpecies = (species: string): boolean => /-\*$/.test(species);

export function canonicalSpeciesId(species: string): string {
  return toId(normalizeBattleForm(species.replace(/-\*$/, "")));
}

/**
 * Clave canónica de un equipo completo (exactamente 6 especies distintas y sin formas ocultas `-*`).
 * Devuelve null si el equipo está incompleto o tiene formas wildcard.
 */
export function teamSignatureKey(speciesList: string[]): string | null {
  if (speciesList.length !== 6 || speciesList.some(isWildcardSpecies)) return null;
  const ids = [...new Set(speciesList.map(canonicalSpeciesId).filter(Boolean))];
  if (ids.length !== 6) return null;
  return ids.sort().join(",");
}
