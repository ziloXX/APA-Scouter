import { useMemo, useState } from "react";
import type { ScoutedTeam } from "../types";
import type { Mode, Summary } from "../hooks/useScoutRunner";
import { useAnalysisFilters } from "../hooks/useAnalysisFilters";
import { computeUsage, computeMoveUsage, computeLeadUsage, computeItemUsage } from "../lib/usage";
import { AnalysisSidebar, type ViewMode } from "./AnalysisSidebar";
import { ResultsToolbar } from "./ResultsToolbar";
import { Pagination } from "./Pagination";
import { TeamRow } from "./TeamRow";
import { UsageTable } from "./UsageTable";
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
  const filters = useAnalysisFilters(results);
  const { baseResults, filteredResults, teamRows } = filters;

  // Cada vista se calcula solo cuando está activa
  const usageRows = useMemo(
    () => (view === "usage" ? computeUsage(baseResults, comboSize) : []),
    [view, baseResults, comboSize],
  );
  const moveRows = useMemo(() => (view === "moves" ? computeMoveUsage(baseResults) : []), [view, baseResults]);
  const leadRows = useMemo(() => (view === "leads" ? computeLeadUsage(baseResults) : []), [view, baseResults]);
  const itemRows = useMemo(() => (view === "items" ? computeItemUsage(baseResults) : []), [view, baseResults]);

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
            ) : view === "moves" ? (
              <MoveUsageCards rows={moveRows} />
            ) : view === "leads" ? (
              <>
                <p className="hint">
                  Leads revelados en {baseResults.filter((r) => r.leads?.length).length} de {baseResults.length}{" "}
                  partidas. Porcentajes sobre las partidas con lead conocido.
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
                  {filters.visible.map((group) => (
                    <TeamRow key={group.team.replayId + group.team.playerName} team={group.team} games={group.games} />
                  ))}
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
