import { Fragment, useState } from "react";
import type { ScoutedTeam } from "../types";
import { PokemonIcon } from "./PokemonIcon";
import { openPokepaste } from "../lib/pokepaste";
import { canonicalSpeciesId } from "../lib/species";
import type { BankSource, InferredTeamView } from "../lib/superbankMatch";
import { PasteIcon, ReplayIcon } from "./icons";

const BANK_SOURCE_LABEL: Record<BankSource, string> = {
  apa: "APA Scouter",
  rb: "Replay Bank",
  sample: "Sample Team",
};

function BankTag() {
  return (
    <span className="bank-tag" title="Estimado desde el superbanco">
      banco
    </span>
  );
}

function ResultBadge({ won }: { won: boolean | undefined }) {
  if (won === undefined) return null;
  return <span className={"result-badge " + (won ? "won" : "lost")}>{won ? "Victoria" : "Derrota"}</span>;
}

function sourceLabel(source: ScoutedTeam["source"]): string {
  return source === "post" ? "Post de Smogon" : source === "reconstruido" ? "Torneo reconstruido" : "Replay pública";
}

interface Props {
  /** Equipo a mostrar (fusionado si el grupo tiene varias partidas) */
  team: ScoutedTeam;
  /** Partidas del grupo, de la más nueva a la más vieja (1 sola si no hay agrupamiento) */
  games: ScoutedTeam[];
  /** Campos completados desde el superbanco (solo para diferenciar visualmente lo inferido) */
  inferred?: InferredTeamView;
}

export function TeamRow({ team, games, inferred }: Props) {
  const [expanded, setExpanded] = useState(false);
  const grouped = games.length > 1;

  const wins = games.filter((g) => g.won === true).length;
  const losses = games.filter((g) => g.won === false).length;

  const date = team.uploadTime ? new Date(team.uploadTime * 1000).toLocaleDateString("es-AR") : "";

  return (
    <div className={"team-row" + (expanded ? " expanded" : "")}>
      <div className="team-row-main" onClick={() => setExpanded(!expanded)} title="Ver detalles del equipo">
        <div className="team-sprites">
          {team.team.map((mon, i) => (
            <PokemonIcon
              key={i}
              mon={mon}
              inferredItem={Boolean(inferred?.mons[canonicalSpeciesId(mon.species)]?.item)}
            />
          ))}
          {grouped && (
            <span className="count-badge" title={`Usado en ${games.length} partidas`}>
              ×{games.length}
            </span>
          )}
        </div>
        <div className="team-actions" onClick={(e) => e.stopPropagation()}>
          <a
            className="icon-btn"
            href={team.replayUrl}
            target="_blank"
            rel="noreferrer"
            title={grouped ? "Ver la replay más reciente con este equipo" : "Ver la replay donde se jugó este equipo"}
          >
            <ReplayIcon />
          </a>
          <button
            className="icon-btn"
            onClick={() => openPokepaste(team)}
            title="Crear un pokepast.es con este equipo (datos de todas sus partidas)"
          >
            <PasteIcon />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="team-details">
          <div className="team-meta">
            <strong>{team.playerName}</strong>
            {grouped ? (
              <>
                {" "}
                · usado en {games.length} partidas
                {(wins > 0 || losses > 0) && (
                  <span className="record">
                    {" "}
                    ({wins}V – {losses}D)
                  </span>
                )}
              </>
            ) : (
              <>
                {" "}
                vs {team.opponentName}
                {date && <span className="date"> · {date}</span>} ·{" "}
                <a href={team.replayUrl} target="_blank" rel="noreferrer">
                  {team.replayId}
                </a>
                <ResultBadge won={team.won} />
                {team.source && <span className="source-badge">{sourceLabel(team.source)}</span>}
              </>
            )}
          </div>

          {grouped && (
            <ul className="game-list">
              {games.map((g) => (
                <li key={g.replayId}>
                  <a href={g.replayUrl} target="_blank" rel="noreferrer">
                    {g.replayId}
                  </a>{" "}
                  vs {g.opponentName}
                  {g.uploadTime && (
                    <span className="date"> · {new Date(g.uploadTime * 1000).toLocaleDateString("es-AR")}</span>
                  )}
                  <ResultBadge won={g.won} />
                  {g.source && <span className="source-badge">{sourceLabel(g.source)}</span>}
                </li>
              ))}
            </ul>
          )}

          {inferred && (
            <div className="bank-match-note">
              <span>
                Completado con el superbanco ({inferred.matchCount}{" "}
                {inferred.matchCount === 1 ? "coincidencia" : "coincidencias"} ·{" "}
                {inferred.sources.map((s) => BANK_SOURCE_LABEL[s]).join(" + ")})
              </span>
              {inferred.refs.length > 0 && (
                <span className="bank-match-refs">
                  {inferred.refs.map((ref, idx) => (
                    <Fragment key={idx}>
                      {idx > 0 && " · "}
                      {ref.url ? (
                        <a
                          href={ref.url}
                          target="_blank"
                          rel="noreferrer"
                          title={ref.player ? `${ref.player} · ${ref.label}` : ref.label}
                        >
                          {ref.label}
                        </a>
                      ) : (
                        <span>{ref.label}</span>
                      )}
                    </Fragment>
                  ))}
                </span>
              )}
            </div>
          )}

          <div className="mon-grid">
            {team.team.map((mon, i) => {
              const monInf = inferred?.mons[canonicalSpeciesId(mon.species)];
              const inferredMoves = new Set(monInf?.moves ?? []);
              return (
                <div key={i} className="mon-card">
                  <div className="mon-header">
                    <PokemonIcon mon={mon} inferredItem={Boolean(monInf?.item)} />
                    <div>
                      <div className="mon-name">{mon.species}</div>
                      <div
                        className={
                          "mon-item" + (mon.item ? (monInf?.item ? " inferred-value" : "") : " unknown-item")
                        }
                      >
                        {mon.item ?? "Ítem no revelado"}
                        {mon.item && monInf?.item && <BankTag />}
                      </div>
                    </div>
                  </div>
                  {mon.ability && (
                    <div className="mon-line">
                      Habilidad:{" "}
                      <span className={"revealed-ability" + (monInf?.ability ? " inferred-value" : "")}>
                        {mon.ability}
                      </span>
                      {monInf?.ability && <BankTag />}
                    </div>
                  )}
                  {mon.teraType && (
                    <div className="mon-line">
                      Tera:{" "}
                      <span className={"revealed-tera" + (monInf?.teraType ? " inferred-value" : "")}>
                        {mon.teraType}
                      </span>
                      {monInf?.teraType && <BankTag />}
                    </div>
                  )}
                  <ul className="mon-moves">
                    {mon.moves.length > 0 ? (
                      mon.moves.map((mv) => {
                        const isInf = inferredMoves.has(mv);
                        return (
                          <li key={mv} className={isInf ? "inferred-move" : undefined}>
                            {mv}
                            {isInf && <BankTag />}
                          </li>
                        );
                      })
                    ) : (
                      <li className="unknown">Sin movimientos revelados</li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
