import { useState } from "react";
import type { ScoutedTeam } from "../types";
import { PokemonIcon } from "./PokemonIcon";
import { openPokepaste } from "../lib/pokepaste";

function ReplayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.54.84l10-6.5a1 1 0 0 0 0-1.68l-10-6.5A1 1 0 0 0 8 5.5z" />
    </svg>
  );
}

function PasteIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="8" y="2.5" width="8" height="4" rx="1" />
      <path d="M16 4.5h2a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2h2" />
      <path d="M9 12h6M9 16h6" />
    </svg>
  );
}

function ResultBadge({ won }: { won: boolean | undefined }) {
  if (won === undefined) return null;
  return (
    <span className={"result-badge " + (won ? "won" : "lost")}>
      {won ? "Victoria" : "Derrota"}
    </span>
  );
}

function sourceLabel(source: ScoutedTeam["source"]): string {
  return source === "post"
    ? "Post de Smogon"
    : source === "reconstruido"
      ? "Torneo reconstruido"
      : "Replay pública";
}

interface Props {
  /** Equipo a mostrar (fusionado si el grupo tiene varias partidas) */
  team: ScoutedTeam;
  /** Partidas del grupo, de la más nueva a la más vieja (1 sola si no hay agrupamiento) */
  games: ScoutedTeam[];
}

export function TeamRow({ team, games }: Props) {
  const [expanded, setExpanded] = useState(false);
  const grouped = games.length > 1;

  const wins = games.filter((g) => g.won === true).length;
  const losses = games.filter((g) => g.won === false).length;

  const date = team.uploadTime
    ? new Date(team.uploadTime * 1000).toLocaleDateString("es-AR")
    : "";

  return (
    <div className={"team-row" + (expanded ? " expanded" : "")}>
      <div
        className="team-row-main"
        onClick={() => setExpanded(!expanded)}
        title="Ver detalles del equipo"
      >
        <div className="team-sprites">
          {team.team.map((mon, i) => (
            <PokemonIcon key={i} mon={mon} />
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
            title={
              grouped
                ? "Ver la replay más reciente con este equipo"
                : "Ver la replay donde se jugó este equipo"
            }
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
                {" "}· usado en {games.length} partidas
                {(wins > 0 || losses > 0) && (
                  <span className="record">
                    {" "}({wins}V – {losses}D)
                  </span>
                )}
              </>
            ) : (
              <>
                {" "}vs {team.opponentName}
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
                    <span className="date">
                      {" "}· {new Date(g.uploadTime * 1000).toLocaleDateString("es-AR")}
                    </span>
                  )}
                  <ResultBadge won={g.won} />
                  {g.source && <span className="source-badge">{sourceLabel(g.source)}</span>}
                </li>
              ))}
            </ul>
          )}

          <div className="mon-grid">
            {team.team.map((mon, i) => (
              <div key={i} className="mon-card">
                <div className="mon-header">
                  <PokemonIcon mon={mon} />
                  <div>
                    <div className="mon-name">{mon.species}</div>
                    <div className={"mon-item" + (mon.item ? "" : " unknown-item")}>
                      {mon.item ?? "Ítem no revelado"}
                    </div>
                  </div>
                </div>
                {mon.ability && (
                  <div className="mon-line">
                    Habilidad: <span className="revealed-ability">{mon.ability}</span>
                  </div>
                )}
                {mon.teraType && (
                  <div className="mon-line">
                    Tera: <span className="revealed-tera">{mon.teraType}</span>
                  </div>
                )}
                <ul className="mon-moves">
                  {mon.moves.length > 0 ? (
                    mon.moves.map((mv) => <li key={mv}>{mv}</li>)
                  ) : (
                    <li className="unknown">Sin movimientos revelados</li>
                  )}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
