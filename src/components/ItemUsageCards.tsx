import { Icons } from "@pkmn/img";
import type { ItemUsageRow } from "../lib/usage";

export function ItemUsageCards({ rows }: { rows: ItemUsageRow[] }) {
  return (
    <div className="move-cards">
      {rows.map((row) => (
        <div key={row.species} className="move-card card">
          <div className="move-card-header">
            <span style={Icons.getPokemon(row.species).css as React.CSSProperties} />
            <div className="move-card-title">
              <span className="mon-name">{row.species}</span>
              <span className="move-card-uses">
                {row.use} {row.use === 1 ? "uso" : "usos"}
              </span>
            </div>
          </div>
          <ol className="move-ranking">
            {row.items.map(({ item, count, pct }) => (
              <li key={item}>
                <div className="move-bar" style={{ width: `${pct}%` }} />
                <span className="move-name">{item}</span>
                <span className="move-count">
                  {count} · {Math.round(pct)}%
                </span>
              </li>
            ))}
          </ol>
          {row.unrevealed > 0 && (
            <p className="hint">
              Ítem no revelado: {row.unrevealed} de {row.use} apariciones.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
