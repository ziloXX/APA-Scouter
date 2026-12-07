import { Fragment, useState } from "react";
import { Icons } from "@pkmn/img";
import type { MatchupRow } from "../lib/usage";
import { ComboCell, winClass } from "./UsageTable";

const PAGE_STEP = 100;

interface Props {
  rows: MatchupRow[];
  comboSize: number;
  baseWinPct: number | null;
}

function deltaTitle(row: MatchupRow, baseWinPct: number | null): string | undefined {
  if (row.deltaPct === null || baseWinPct === null) return undefined;
  const sign = row.deltaPct >= 0 ? "+" : "";
  return `${sign}${row.deltaPct.toFixed(1)} pts vs su ${baseWinPct.toFixed(1)}% general (${row.wins}V–${row.losses}D)`;
}

/** Tabla de rendimiento del jugador scouteado frente a Pokémon y cores rivales, con replays desplegables. */
export function MatchupTable({ rows, comboSize, baseWinPct }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState(PAGE_STEP);

  const toggle = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  const visible = rows.slice(0, limit);
  const remaining = rows.length - visible.length;

  return (
    <div className="usage-wrap card">
      <table className="usage-table">
        <thead>
          <tr>
            <th className="col-rank">#</th>
            <th className="col-combo">{comboSize === 1 ? "Pokémon rival" : `Core rival de ${comboSize}`}</th>
            <th className="col-num">Partidas</th>
            <th className="col-num">Frec. %</th>
            <th className="col-num col-record">V–D</th>
            <th className="col-num">Win %</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row, i) => {
            const key = row.combo.join("|");
            const isOpen = expanded.has(key);
            return (
              <Fragment key={key}>
                <tr
                  className={"matchup-row" + (isOpen ? " expanded" : "")}
                  onClick={() => toggle(key)}
                  title={isOpen ? "Ocultar partidas" : "Ver partidas contra este rival"}
                >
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
                  <td className="col-num col-record">{row.withResult > 0 ? `${row.wins}–${row.losses}` : "—"}</td>
                  <td className={"col-num " + winClass(row.winPct)} title={deltaTitle(row, baseWinPct)}>
                    {row.winPct === null ? "—" : `${row.winPct.toFixed(1)}%`}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="matchup-detail-row">
                    <td colSpan={6} className="matchup-detail-cell">
                      <ul className="game-list matchup-games">
                        {row.games.map((g) => (
                          <li key={g.replayId + g.playerName} className="matchup-game-item">
                            <div className="matchup-game-meta">
                              <a href={g.replayUrl} target="_blank" rel="noreferrer">
                                {g.replayId}
                              </a>{" "}
                              vs {g.opponentName}
                              {g.uploadTime && (
                                <span className="date">
                                  {" "}
                                  · {new Date(g.uploadTime * 1000).toLocaleDateString("es-AR")}
                                </span>
                              )}
                              {g.tournament && <span className="source-badge">{g.tournament}</span>}
                              {g.won !== undefined && (
                                <span className={"result-badge " + (g.won ? "won" : "lost")}>
                                  {g.won ? "Victoria" : "Derrota"}
                                </span>
                              )}
                            </div>
                            {g.team.length > 0 && (
                              <div className="matchup-own-team" title="Equipo que llevó el scouteado en esta partida">
                                <span className="matchup-own-team-label">Su equipo:</span>
                                {g.team.map((mon, idx) => (
                                  <span
                                    key={idx}
                                    className="matchup-own-mon"
                                    title={mon.species}
                                    style={Icons.getPokemon(mon.species).css as React.CSSProperties}
                                  />
                                ))}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {remaining > 0 && (
        <div className="table-more">
          <button onClick={() => setLimit((n) => n + PAGE_STEP)}>Mostrar más ({remaining} restantes)</button>
        </div>
      )}
    </div>
  );
}
