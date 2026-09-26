import { useMemo, useState } from "react";
import { Icons } from "@pkmn/img";
import type { ScoutedTeam } from "../types";
import { TeamRow } from "./TeamRow";
import { UsageTable } from "./UsageTable";
import { MoveUsageCards } from "./MoveUsageCards";
import { ItemUsageCards } from "./ItemUsageCards";
import { computeUsage, computeMoveUsage, computeLeadUsage, computeItemUsage } from "../lib/usage";
import { groupTeams, type TeamGroup } from "../lib/groupTeams";
import { toId } from "../lib/normalize";
import { dbApi } from "../lib/scoutCache";

interface Props {
  mode: "livetour" | "smogon";
  results: ScoutedTeam[];
  /** Pares etiqueta/valor para el resumen de la barra lateral */
  summary: Array<{ label: string; value: string }>;
  /** true mientras se buscan novedades en segundo plano (scout cacheado) */
  refreshing?: boolean;
  warning?: string;
  onNewScout: () => void;
}

type ViewMode = "teams" | "usage" | "moves" | "leads" | "items";

const PAGE_SIZES = [5, 10, 20, 50];

export function Analysis({ mode, results, summary, refreshing, warning, onNewScout }: Props) {
  const [view, setView] = useState<ViewMode>("teams");

  // --- Filtro de torneos (aplica a ambas vistas) ---
  const [hiddenTournaments, setHiddenTournaments] = useState<Set<string>>(new Set());

  // --- Filtro de alts: desactivar una que se sospeche incorrecta ---
  const [hiddenAlts, setHiddenAlts] = useState<Set<string>>(new Set());

  // --- Filtro por año: mostrar solo partidas desde este año en adelante ---
  const [fromYear, setFromYear] = useState<number | null>(null);

  // --- Filtro de Pokémon (vista de equipos) ---
  const [pokeFilter, setPokeFilter] = useState<string[]>([]);
  const [filterInput, setFilterInput] = useState("");

  // --- Agrupar partidas del mismo equipo (solo visual: Usage/Moves usan todo) ---
  const [groupRepeats, setGroupRepeats] = useState(true);

  // --- Copiado de la lista de replays visibles ---
  const [copied, setCopied] = useState(false);

  // --- Compartir scout (enlace estable por usuario y tier en Smogon) ---
  const [shareState, setShareState] = useState<"idle" | "saving" | "copied" | "error">("idle");

  // --- Slider de combos (vista de usage) ---
  const [comboSize, setComboSize] = useState(1);

  // --- Paginación (vista de equipos) ---
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);

  /** Torneos presentes en los resultados, con cuántos equipos aporta cada uno */
  const tournaments = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of results) {
      if (!r.tournament) continue;
      counts.set(r.tournament, (counts.get(r.tournament) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [results]);

  /** Alts (nombres de jugador) presentes en los resultados, con su conteo */
  const alts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of results) counts.set(r.playerName, (counts.get(r.playerName) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [results]);

  /** Años presentes en los resultados (de la más vieja a la más nueva) */
  const years = useMemo(() => {
    const set = new Set<number>();
    for (const r of results) {
      if (r.uploadTime) set.add(new Date(r.uploadTime * 1000).getFullYear());
    }
    return [...set].sort((a, b) => a - b);
  }, [results]);

  const minYear = years[0] ?? 0;
  const maxYear = years[years.length - 1] ?? 0;
  const activeYear = fromYear ?? minYear;

  /** Resultados tras los filtros de torneo, alt y año (base para todas las vistas) */
  const baseResults = useMemo(() => {
    let out = results;
    if (hiddenTournaments.size > 0) out = out.filter((r) => !hiddenTournaments.has(r.tournament ?? ""));
    if (hiddenAlts.size > 0) out = out.filter((r) => !hiddenAlts.has(r.playerName));
    if (fromYear !== null && fromYear > minYear) {
      // Las partidas sin fecha se conservan: no hay dato para descartarlas
      out = out.filter(
        (r) => !r.uploadTime || new Date(r.uploadTime * 1000).getFullYear() >= fromYear
      );
    }
    return out;
  }, [results, hiddenTournaments, hiddenAlts, fromYear, minYear]);

  /** Todas las especies vistas en los teams del rival, para autocompletar el filtro */
  const allSpecies = useMemo(
    () =>
      [...new Set(baseResults.flatMap((r) => r.team.map((m) => m.species)))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [baseResults]
  );

  const filteredResults = useMemo(() => {
    if (pokeFilter.length === 0) return baseResults;
    return baseResults.filter((r) =>
      pokeFilter.every((sp) => r.team.some((m) => m.species === sp))
    );
  }, [baseResults, pokeFilter]);

  const usageRows = useMemo(
    () => (view === "usage" ? computeUsage(baseResults, comboSize) : []),
    [view, baseResults, comboSize]
  );

  const moveRows = useMemo(
    () => (view === "moves" ? computeMoveUsage(baseResults) : []),
    [view, baseResults]
  );
  const leadRows = useMemo(() => view === "leads" ? computeLeadUsage(baseResults) : [], [view, baseResults]);
  const itemRows = useMemo(() => view === "items" ? computeItemUsage(baseResults) : [], [view, baseResults]);
  const leadGames = baseResults.filter((r) => r.leads?.length).length;

  const toggleTournament = (name: string) => {
    const next = new Set(hiddenTournaments);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setHiddenTournaments(next);
    setPage(0);
  };

  const toggleAlt = (name: string) => {
    const next = new Set(hiddenAlts);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setHiddenAlts(next);
    setPage(0);
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  };

  const shareScout = async () => {
    if (shareState === "saving" || refreshing || warning) return;
    try {
      setShareState("saving");
      const smogonId = summary.find((row) => row.label === "Rival (Smogon)")?.value;
      const format = summary.find((row) => row.label === "Tier")?.value;
      const r = await dbApi<{ token: string }>("/shared", {
        kind: mode, summary, results,
        ...(mode === "smogon" ? { smogonId: toId(smogonId ?? ""), format } : {}),
      });
      const token = r.token;
      const url = `${location.origin}${location.pathname}#/scout/${token}`;
      await copyText(url);
      setShareState("copied");
      setTimeout(() => setShareState("idle"), 2500);
    } catch {
      setShareState("error");
      setTimeout(() => setShareState("idle"), 2500);
    }
  };

  const copyReplayList = async () => {
    await copyText(filteredResults.map((r) => r.replayUrl).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const addFilter = (raw: string) => {
    const match = allSpecies.find((sp) => toId(sp) === toId(raw));
    if (match && !pokeFilter.includes(match)) {
      setPokeFilter([...pokeFilter, match]);
      setPage(0);
    }
    setFilterInput("");
  };

  const removeFilter = (sp: string) => {
    setPokeFilter(pokeFilter.filter((s) => s !== sp));
    setPage(0);
  };

  /** Filas de la vista Equipos: grupos (equipos repetidos fusionados) o partidas sueltas */
  const teamRows: TeamGroup[] = useMemo(
    () =>
      groupRepeats
        ? groupTeams(filteredResults)
        : filteredResults.map((t) => ({ team: t, games: [t] })),
    [filteredResults, groupRepeats]
  );

  const totalPages = Math.max(1, Math.ceil(teamRows.length / pageSize));
  const currentPage = Math.min(page, totalPages - 1);
  const visible = useMemo(
    () => teamRows.slice(currentPage * pageSize, (currentPage + 1) * pageSize),
    [teamRows, currentPage, pageSize]
  );

  const goTo = (p: number) => setPage(Math.max(0, Math.min(totalPages - 1, p)));

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    const from = Math.max(0, currentPage - 2);
    const to = Math.min(totalPages - 1, currentPage + 2);
    for (let i = from; i <= to; i++) nums.push(i);
    return nums;
  }, [currentPage, totalPages]);

  return (
    <div className="analysis">
      <aside className="sidebar card">
        <h3>Análisis</h3>
        {warning && <p className="error" role="status">{warning}</p>}
        <div className="summary">
          {summary.map(({ label, value }) => (
            <div key={label}>
              <span className="label">{label}</span>
              <span>{value}</span>
            </div>
          ))}
          <div>
            <span className="label">Equipos encontrados</span>
            <span>{results.length}</span>
          </div>
        </div>

        {years.length > 1 && (
          <div className="sidebar-section">
            <h4>Desde el año</h4>
            <div className="combo-slider">
              <input
                type="range"
                min={minYear}
                max={maxYear}
                step={1}
                value={activeYear}
                onChange={(e) => {
                  setFromYear(Number(e.target.value));
                  setPage(0);
                }}
              />
              <div className="combo-ticks">
                {Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i).map((y) => (
                  <span key={y} className={y === activeYear ? "active" : ""}>
                    {String(y).slice(2)}
                  </span>
                ))}
              </div>
            </div>
            <p className="hint">
              {activeYear === minYear
                ? "Mostrando todas las partidas."
                : `Solo partidas desde ${activeYear}.`}
            </p>
          </div>
        )}

        <div className="sidebar-section">
          <h4>Visualización</h4>
          <div className="segmented view-selector">
            <button
              className={view === "teams" ? "active" : ""}
              onClick={() => setView("teams")}
            >
              Equipos
            </button>
            <button
              className={view === "usage" ? "active" : ""}
              onClick={() => setView("usage")}
            >
              Usage
            </button>
            <button
              className={view === "moves" ? "active" : ""}
              onClick={() => setView("moves")}
            >
              Moves
            </button>
            <button className={view === "leads" ? "active" : ""} onClick={() => setView("leads")}>Leads</button>
            <button className={view === "items" ? "active" : ""} onClick={() => setView("items")}>Items</button>
          </div>
        </div>

        {alts.length > 1 && (
          <div className="sidebar-section">
            <h4>Alts vistas</h4>
            <p className="hint">Destildá una si sospechás que no es del rival.</p>
            <div className="tournament-list">
              {alts.map(([name, count]) => (
                <label key={name} className="tournament-option">
                  <input
                    type="checkbox"
                    checked={!hiddenAlts.has(name)}
                    onChange={() => toggleAlt(name)}
                  />
                  <span className="tournament-name">{name}</span>
                  <span className="tournament-count">{count}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {tournaments.length > 0 && (
          <div className="sidebar-section">
            <h4>Torneos</h4>
            <div className="tournament-list">
              {tournaments.map(([name, count]) => (
                <label key={name} className="tournament-option">
                  <input
                    type="checkbox"
                    checked={!hiddenTournaments.has(name)}
                    onChange={() => toggleTournament(name)}
                  />
                  <span className="tournament-name">{name}</span>
                  <span className="tournament-count">{count}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {view === "teams" && (
          <div className="sidebar-section">
            <h4>Equipos repetidos</h4>
            <label className="tournament-option">
              <input
                type="checkbox"
                checked={groupRepeats}
                onChange={() => {
                  setGroupRepeats(!groupRepeats);
                  setPage(0);
                }}
              />
              <span className="tournament-name">Agrupar equipos repetidos</span>
            </label>
            <p className="hint">
              Fusiona lo revelado en todas sus partidas. Usage y Moves siempre cuentan cada
              partida por separado.
            </p>
          </div>
        )}

        {view === "teams" && (
          <div className="sidebar-section">
            <h4>Filtrar por Pokémon</h4>
            <p className="hint">Solo se muestran los equipos que contengan todos los elegidos.</p>
            <input
              list="species-options"
              value={filterInput}
              placeholder="Ej: Jirachi"
              onChange={(e) => {
                setFilterInput(e.target.value);
                // datalist: al elegir una opción llega el valor completo
                if (allSpecies.some((sp) => toId(sp) === toId(e.target.value))) {
                  addFilter(e.target.value);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") addFilter(filterInput);
              }}
            />
            <datalist id="species-options">
              {allSpecies.map((sp) => (
                <option key={sp} value={sp} />
              ))}
            </datalist>
            {pokeFilter.length > 0 && (
              <div className="filter-chips">
                {pokeFilter.map((sp) => (
                  <button
                    key={sp}
                    className="chip"
                    onClick={() => removeFilter(sp)}
                    title="Quitar filtro"
                  >
                    <span style={Icons.getPokemon(sp).css as React.CSSProperties} />
                    {sp} ✕
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {view === "usage" && (
          <div className="sidebar-section">
            <h4>Tamaño del análisis</h4>
            <p className="hint">
              {comboSize === 1
                ? "Usage de cada Pokémon suelto."
                : `Usage de combos de ${comboSize} Pokémon usados juntos.`}
            </p>
            <div className="combo-slider">
              <input
                type="range"
                min={1}
                max={6}
                step={1}
                value={comboSize}
                onChange={(e) => setComboSize(Number(e.target.value))}
              />
              <div className="combo-ticks">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <span key={n} className={n === comboSize ? "active" : ""}>
                    {n}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        <button className="primary" onClick={onNewScout}>
          Nuevo scouting
        </button>
      </aside>

      <main className="results">
        {refreshing && (
          <div className="refresh-banner">
            <span className="spinner" /> Buscando partidas nuevas… (los resultados se actualizan
            solos)
          </div>
        )}
        {results.length === 0 ? (
          <div className="card empty">
            <h3>No se encontraron partidas</h3>
            <p>
              No apareció ningún equipo del rival con estos parámetros. Probá ampliar el
              rango/fechas o revisar los nombres ingresados.
            </p>
          </div>
        ) : (
          <>
            <div className="results-toolbar">
              <span className="hint">
                {view !== "teams"
                ? `${baseResults.length} ${baseResults.length === 1 ? "partida" : "partidas"}`
                  : groupRepeats && teamRows.length !== filteredResults.length
                    ? `${teamRows.length} equipos · ${filteredResults.length} partidas`
                    : filteredResults.length !== results.length
                      ? `${filteredResults.length} de ${results.length} equipos`
                      : `${results.length} equipos`}
              </span>
              <div className="toolbar-actions">
                {view === "teams" && (
                  <button
                    className={"copy-btn" + (copied ? " copied" : "")}
                    onClick={copyReplayList}
                  >
                    {copied ? (
                      "¡Copiadas!"
                    ) : (
                      <>
                        <svg
                          viewBox="0 0 24 24"
                          width="14"
                          height="14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <rect x="9" y="9" width="12" height="12" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        Copiar replays
                      </>
                    )}
                  </button>
                )}
                <button
                  className={"copy-btn" + (shareState === "copied" ? " copied" : "")}
                  onClick={shareScout}
                  disabled={shareState === "saving" || refreshing || Boolean(warning)}
                  title="Genera un link para que otros vean este scout"
                >
                  {shareState === "copied" ? (
                    "¡Link copiado!"
                  ) : shareState === "saving" ? (
                    "Guardando…"
                  ) : shareState === "error" ? (
                    "Error al compartir"
                  ) : (
                    <>
                      <svg
                        viewBox="0 0 24 24"
                        width="14"
                        height="14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <circle cx="18" cy="5" r="3" />
                        <circle cx="6" cy="12" r="3" />
                        <circle cx="18" cy="19" r="3" />
                        <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
                      </svg>
                      Compartir Scout
                    </>
                  )}
                </button>
              </div>
            </div>

            {view === "usage" ? (
              <UsageTable rows={usageRows} comboSize={comboSize} />
            ) : view === "moves" ? (
              <MoveUsageCards rows={moveRows} />
            ) : view === "leads" ? (
              <>
                <p className="hint">Leads revelados en {leadGames} de {baseResults.length} partidas. Porcentajes sobre las partidas con lead conocido.</p>
                {leadRows.length ? <UsageTable rows={leadRows} comboSize={1} /> : <div className="card empty"><h3>No hay leads registrados</h3><p>Repetí el scout para obtener los leads de las replays disponibles.</p></div>}
              </>
            ) : view === "items" ? (
              <>
                <p className="hint">Objetos revelados por Pokémon. Porcentajes sobre todas sus apariciones, incluidos los ítems no revelados.</p>
                <ItemUsageCards rows={itemRows} />
              </>
            ) : filteredResults.length === 0 ? (
              <div className="card empty">
                <h3>Ningún equipo coincide con el filtro</h3>
                <p>El rival no usó a {pokeFilter.join(" + ")} en un mismo equipo.</p>
              </div>
            ) : (
              <>
                <div className="team-list card">
              {visible.map((group) => (
                <TeamRow
                  key={group.team.replayId + group.team.playerName}
                  team={group.team}
                  games={group.games}
                />
              ))}
            </div>

            <div className="pagination-bar">
              <div className="pagination">
                <button onClick={() => goTo(0)} disabled={currentPage === 0}>
                  «
                </button>
                <button onClick={() => goTo(currentPage - 1)} disabled={currentPage === 0}>
                  ‹
                </button>
                {pageNumbers.map((p) => (
                  <button
                    key={p}
                    className={p === currentPage ? "active" : ""}
                    onClick={() => goTo(p)}
                  >
                    {p + 1}
                  </button>
                ))}
                <button
                  onClick={() => goTo(currentPage + 1)}
                  disabled={currentPage >= totalPages - 1}
                >
                  ›
                </button>
                <button
                  onClick={() => goTo(totalPages - 1)}
                  disabled={currentPage >= totalPages - 1}
                >
                  »
                </button>
              </div>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
              >
                {PAGE_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
