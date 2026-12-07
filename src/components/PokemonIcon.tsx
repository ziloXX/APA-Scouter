import { Icons } from "@pkmn/img";
import type { PokemonSet } from "../types";

/** Sprite mini del Pokémon con el ícono de su ítem superpuesto (si se reveló o completó del banco) */
export function PokemonIcon({ mon, inferredItem }: { mon: PokemonSet; inferredItem?: boolean }) {
  const pokeCss = Icons.getPokemon(mon.species).css;
  const itemCss = mon.item ? Icons.getItem(mon.item).css : null;

  const title =
    mon.species +
    (mon.item ? ` @ ${mon.item}${inferredItem ? " (banco)" : ""}` : "") +
    (mon.ability ? `\nHabilidad: ${mon.ability}` : "") +
    (mon.teraType ? `\nTera: ${mon.teraType}` : "") +
    (mon.moves.length ? `\n- ${mon.moves.join("\n- ")}` : "");

  return (
    <span className="poke-icon" title={title}>
      <span style={pokeCss as React.CSSProperties} />
      {itemCss && (
        <span
          className={"item-icon" + (inferredItem ? " inferred-item" : "")}
          style={itemCss as React.CSSProperties}
        />
      )}
    </span>
  );
}
