import { Icons } from "@pkmn/img";
import type { MoveUsageRow } from "../lib/usage";

export function MoveUsageCards({ rows }: { rows: MoveUsageRow[] }) {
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
          {row.moves.length === 0 ? (
            <p className="hint">Sin movimientos revelados</p>
          ) : (
            <ol className="move-ranking">
              {row.moves.map(({ move, count, pct }) => (
                <li key={move}>
                  <div className="move-bar" style={{ width: `${pct}%` }} />
                  <span className="move-name">{move}</span>
                  <span className="move-count">
                    {count} · {Math.round(pct)}%
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </div>
  );
}
