import { useEffect, useMemo, useState } from "react";
import type { ScoutedTeam } from "../types";
import type { Mode, Summary } from "../hooks/useScoutRunner";
import { useAnalysisFilters } from "../hooks/useAnalysisFilters";
import { completeScoutTeams } from "../lib/superbankClient";
import { applyBankToGame, resolveGroupTeam, scoutGameKey, type TeamBankMatch } from "../lib/superbankMatch";
import {
  computeUsage,
  computeMatchups,
  computeMoveUsage,
  computeLeadUsage,
  computeItemUsage,
  type MatchupSort,
} from "../lib/usage";
import { AnalysisSidebar, type ViewMode } from "./AnalysisSidebar";
import { ResultsToolbar } from "./ResultsToolbar";
import { Pagination } from "./Pagination";
import { TeamRow } from "./TeamRow";
import { UsageTable } from "./UsageTable";
import { MatchupTable } from "./MatchupTable";
import { MoveUsageCards } from "./MoveUsageCards";
import { ItemUsageCards } from "./ItemUsageCards";

interface Props {
  mode: Mode;
  results: ScoutedTeam[];
  /** Pares etiqueta/valor para el resumen de la barra lateral */
  summary: Summary;
  /** true mientras se buscan novedades en segundo plano (scout cacheado) */
  refreshing?: boolean;
  warning?: string;
  demoPresetId?: string;
  onNewScout: () => void;
}

const PAGE_SIZES = [5, 10, 20, 50];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Analysis({ mode, results, summary, refreshing, warning, demoPresetId, onNewScout }: Props) {
  const [view, setView] = useState<ViewMode>("teams");
  const [comboSize, setComboSize] = useState(1);
  const [matchupComboSize, setMatchupComboSize] = useState(1);
  const [matchupSort, setMatchupSort] = useState<MatchupSort>("worst");
  const [matchupMinGames, setMatchupMinGames] = useState(1);
  const [useBank, setUseBank] = useState(true);
  const [bankStatus, setBankStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [bankMatches, setBankMatches] = useState<Record<string, TeamBankMatch>>({});
  const filters = useAnalysisFilters(results);
  const { baseResults, filteredResults, teamRows } = filters;

  useEffect(() => {
    const signal = { cancelled: false };
    setBankMatches({});
    if (results.length === 0) {
      setBankStatus("ready");
      return;
    }
    setBankStatus("loading");
    completeScoutTeams(results, signal).then(
      (res) => {
        if (signal.cancelled) return;
        setBankMatches(res.matches);
        setBankStatus("ready");
      },
      () => {
        if (signal.cancelled) return;
        setBankStatus("error");
      },
    );
    return () => {
      signal.cancelled = true;
    };
  }, [results]);

  const effectiveBaseResults = useMemo(
    () => (useBank ? baseResults.map((g) => applyBankToGame(g, bankMatches[scoutGameKey(g)])) : baseResults),
    [baseResults, bankMatches, useBank],
  );
  const bankMatchedCount = useMemo(
    () => baseResults.filter((g) => Boolean(bankMatches[scoutGameKey(g)])).length,
    [baseResults, bankMatches],
  );

  // Cada vista se calcula solo cuando está activa
  const usageRows = useMemo(
    () => (view === "usage" ? computeUsage(baseResults, comboSize) : []),
    [view, baseResults, comboSize],
  );
  const matchups = useMemo(
    () => (view === "matchups" ? computeMatchups(baseResults, matchupComboSize, matchupSort, matchupMinGames) : null),
    [view, baseResults, matchupComboSize, matchupSort, matchupMinGames],
  );
  const moveRows = useMemo(
    () => (view === "moves" ? computeMoveUsage(effectiveBaseResults) : []),
    [view, effectiveBaseResults],
  );
  const leadRows = useMemo(() => (view === "leads" ? computeLeadUsage(baseResults) : []), [view, baseResults]);
  const itemRows = useMemo(
    () => (view === "items" ? computeItemUsage(effectiveBaseResults) : []),
    [view, effectiveBaseResults],
  );

  const countLabel =
    view !== "teams"
      ? plural(baseResults.length, "partida", "partidas")
      : filters.groupRepeats && teamRows.length !== filteredResults.length
        ? `${teamRows.length} equipos · ${filteredResults.length} partidas`
        : filteredResults.length !== results.length
          ? `${filteredResults.length} de ${results.length} equipos`
          : `${results.length} equipos`;

  return (
    <div className="analysis">
      <AnalysisSidebar
        summary={summary}
        total={results.length}
        warning={warning}
        view={view}
        onView={setView}
        filters={filters}
        comboSize={comboSize}
        onComboSize={setComboSize}
        matchupComboSize={matchupComboSize}
        onMatchupComboSize={setMatchupComboSize}
        matchupSort={matchupSort}
        onMatchupSort={setMatchupSort}
        matchupMinGames={matchupMinGames}
        onMatchupMinGames={setMatchupMinGames}
        useBank={useBank}
        onUseBank={setUseBank}
        bankStatus={bankStatus}
        bankMatchedCount={bankMatchedCount}
        bankTotalCount={baseResults.length}
        onNewScout={onNewScout}
      />

      <main className="results">
        {refreshing && (
          <div className="refresh-banner">
            <span className="spinner" /> Buscando partidas nuevas… (los resultados se actualizan solos)
          </div>
        )}
        {results.length === 0 ? (
          <div className="card empty">
            <h3>No se encontraron partidas</h3>
            <p>
              No apareció ningún equipo del rival con estos parámetros. Probá ampliar el rango/fechas o revisar los
              nombres ingresados.
            </p>
          </div>
        ) : (
          <>
            <ResultsToolbar
              mode={mode}
              label={countLabel}
              summary={summary}
              results={results}
              replayUrls={view === "teams" ? filteredResults.map((r) => r.replayUrl) : undefined}
              demoPresetId={demoPresetId}
            />
            {view === "usage" ? (
              <UsageTable rows={usageRows} comboSize={comboSize} />
            ) : view === "matchups" ? (
              !matchups || matchups.totalWithOpponent === 0 ? (
                <div className="card empty">
                  <h3>No hay equipos rivales registrados</h3>
                  <p>Repetí el scout para guardar los equipos rivales de las replays disponibles.</p>
                </div>
              ) : (
                <>
                  <p className="hint">
                    {matchups.totalWithOpponent < baseResults.length &&
                      `Datos del rival en ${matchups.totalWithOpponent} de ${baseResults.length} partidas. `}
                    {matchups.baseWinPct !== null &&
                      `Winrate general: ${matchups.baseWinPct.toFixed(1)}% (${matchups.wins}V–${matchups.losses}D). `}
                    Win % rojo = le cuesta ganar; hacé clic en una fila para ver las replays.
                  </p>
                  {matchups.rows.length > 0 ? (
                    <MatchupTable
                      key={`${matchupComboSize}-${matchupSort}-${matchupMinGames}`}
                      rows={matchups.rows}
                      comboSize={matchupComboSize}
                      baseWinPct={matchups.baseWinPct}
                    />
                  ) : (
                    <div className="card empty">
                      <h3>Sin cruces con ese mínimo</h3>
                      <p>
                        {matchupMinGames > 1
                          ? `Ningún ${matchupComboSize === 1 ? "Pokémon rival" : `core de ${matchupComboSize}`} aparece en al menos ${matchupMinGames} partidas.`
                          : `Ningún equipo rival reveló al menos ${matchupComboSize} Pokémon.`}
                      </p>
                      {matchupMinGames > 1 && <button onClick={() => setMatchupMinGames(1)}>Bajar mínimo a 1</button>}
                    </div>
                  )}
                </>
              )
            ) : view === "moves" ? (
              <>
                {useBank && bankMatchedCount > 0 && (
                  <p className="hint">
                    Incluye movimientos completados con el superbanco ({bankMatchedCount} de {baseResults.length}{" "}
                    partidas). Destildá el check en la barra lateral para ver solo los 100% revelados.
                  </p>
                )}
                <MoveUsageCards rows={moveRows} />
              </>
            ) : view === "leads" ? (
              <>
                <p className="hint">
                  Leads revelados en {baseResults.filter((r) => r.leads?.length).length} de {baseResults.length}{" "}
                  partidas. <strong>Uso %</strong> mide sobre todas las partidas con lead conocido;{" "}
                  <strong>Lead %</strong> qué tan seguido abre con ese Pokémon cuando lo lleva en el equipo.
                </p>
                {leadRows.length ? (
                  <UsageTable rows={leadRows} comboSize={1} />
                ) : (
                  <div className="card empty">
                    <h3>No hay leads registrados</h3>
                    <p>Repetí el scout para obtener los leads de las replays disponibles.</p>
                  </div>
                )}
              </>
            ) : view === "items" ? (
              <>
                <p className="hint">
                  Objetos revelados por Pokémon. Porcentajes sobre todas sus apariciones, incluidos los ítems no
                  revelados.
                  {useBank &&
                    bankMatchedCount > 0 &&
                    ` Incluye ítems completados con el superbanco (${bankMatchedCount} partidas); destildá el check para ver solo lo 100% revelado.`}
                </p>
                <ItemUsageCards rows={itemRows} />
              </>
            ) : filteredResults.length === 0 ? (
              <div className="card empty">
                <h3>Ningún equipo coincide con el filtro</h3>
                <p>El rival no usó a {filters.pokeFilter.join(" + ")} en un mismo equipo.</p>
              </div>
            ) : (
              <>
                <div className="team-list card">
                  {filters.visible.map((group) => {
                    const resolved = resolveGroupTeam(group.team, group.games, bankMatches, useBank);
                    return (
                      <TeamRow
                        key={group.team.replayId + group.team.playerName}
                        team={resolved.team}
                        games={group.games}
                        inferred={resolved.inferred}
                      />
                    );
                  })}
                </div>
                <Pagination
                  page={filters.page}
                  totalPages={filters.totalPages}
                  pageSize={filters.pageSize}
                  pageSizes={PAGE_SIZES}
                  onPage={filters.setPage}
                  onPageSize={filters.setPageSize}
                />
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
