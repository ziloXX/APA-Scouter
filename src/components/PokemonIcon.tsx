import { Icons } from "@pkmn/img";
import type { PokemonSet } from "../types";

/** Sprite mini del Pokémon con el ícono de su ítem superpuesto (si se reveló) */
export function PokemonIcon({ mon }: { mon: PokemonSet }) {
  const pokeCss = Icons.getPokemon(mon.species).css;
  const itemCss = mon.item ? Icons.getItem(mon.item).css : null;

  const title =
    mon.species +
    (mon.item ? ` @ ${mon.item}` : "") +
    (mon.ability ? `\nHabilidad: ${mon.ability}` : "") +
    (mon.teraType ? `\nTera: ${mon.teraType}` : "") +
    (mon.moves.length ? `\n- ${mon.moves.join("\n- ")}` : "");

  return (
    <span className="poke-icon" title={title}>
      <span style={pokeCss as React.CSSProperties} />
      {itemCss && <span className="item-icon" style={itemCss as React.CSSProperties} />}
    </span>
  );
}
