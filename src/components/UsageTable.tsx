import { Icons } from "@pkmn/img";
import type { UsageRow } from "../lib/usage";

export type UsageTableRow = UsageRow & { teamUse?: number; leadRatePct?: number };

export function winClass(pct: number | null): string {
  if (pct === null) return "win-unknown";
  if (pct > 50) return "win-good";
  if (pct < 50) return "win-bad";
  return "win-even";
}

export function ComboCell({ combo }: { combo: string[] }) {
  return (
    <div className="combo-cell">
      {combo.map((sp) => (
        <span key={sp} className="combo-mon">
          <span style={Icons.getPokemon(sp).css as React.CSSProperties} />
          <span className="combo-name">{sp}</span>
        </span>
      ))}
    </div>
  );
}

export function UsageTable({ rows, comboSize }: { rows: UsageTableRow[]; comboSize: number }) {
  const hasLeadRate = rows.some((r) => r.leadRatePct !== undefined);
  return (
    <div className="usage-wrap card">
      <table className="usage-table">
        <thead>
          <tr>
            <th className="col-rank">#</th>
            <th className="col-combo">{comboSize === 1 ? "Pokémon" : `Combos de ${comboSize}`}</th>
            <th className="col-num">Usos</th>
            <th className="col-num">Uso %</th>
            {hasLeadRate && (
              <th
                className="col-num col-lead-rate"
                title="Porcentaje de veces que abre de lead cuando lleva ese Pokémon en el equipo"
              >
                Lead %
              </th>
            )}
            <th className="col-num">Win %</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.combo.join("|")}>
              <td className="col-rank">{i + 1}</td>
              <td className="col-combo">
                <ComboCell combo={row.combo} />
              </td>
              <td className="col-num">{row.use}</td>
              <td className="col-num">
                <div className="usage-pct">
                  <div className="usage-bar" style={{ width: `${row.usagePct}%` }} />
                  <span>{row.usagePct.toFixed(1)}%</span>
                </div>
              </td>
              {hasLeadRate && (
                <td
                  className="col-num col-lead-rate"
                  title={
                    row.leadRatePct !== undefined
                      ? `Lead en ${row.use} de ${row.teamUse} partidas donde lo llevó`
                      : undefined
                  }
                >
                  {row.leadRatePct === undefined ? (
                    "—"
                  ) : (
                    <div className="usage-pct">
                      <div className="usage-bar lead-rate-bar" style={{ width: `${row.leadRatePct}%` }} />
                      <span>
                        {row.leadRatePct.toFixed(1)}%
                        <small className="lead-ratio">
                          {" "}
                          ({row.use}/{row.teamUse})
                        </small>
                      </span>
                    </div>
                  )}
                </td>
              )}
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
