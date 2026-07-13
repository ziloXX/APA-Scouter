import { Icons } from "@pkmn/img";
import type { UsageRow } from "../lib/usage";

function winClass(pct: number | null): string {
  if (pct === null) return "win-unknown";
  if (pct > 50) return "win-good";
  if (pct < 50) return "win-bad";
  return "win-even";
}

export function UsageTable({ rows, comboSize }: { rows: UsageRow[]; comboSize: number }) {
  return (
    <div className="usage-wrap card">
      <table className="usage-table">
        <thead>
          <tr>
            <th className="col-rank">#</th>
            <th className="col-combo">
              {comboSize === 1 ? "Pokémon" : `Combos de ${comboSize}`}
            </th>
            <th className="col-num">Usos</th>
            <th className="col-num">Uso %</th>
            <th className="col-num">Win %</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.combo.join("|")}>
              <td className="col-rank">{i + 1}</td>
              <td className="col-combo">
                <div className="combo-cell">
                  {row.combo.map((sp) => (
                    <span key={sp} className="combo-mon">
                      <span style={Icons.getPokemon(sp).css as React.CSSProperties} />
                      <span className="combo-name">{sp}</span>
                    </span>
                  ))}
                </div>
              </td>
              <td className="col-num">{row.use}</td>
              <td className="col-num">
                <div className="usage-pct">
                  <div className="usage-bar" style={{ width: `${row.usagePct}%` }} />
                  <span>{row.usagePct.toFixed(1)}%</span>
                </div>
              </td>
              <td className={"col-num " + winClass(row.winPct)}>
                {row.winPct === null ? "—" : `${row.winPct.toFixed(1)}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
