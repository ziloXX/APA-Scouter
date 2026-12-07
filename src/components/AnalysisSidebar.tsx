import { useState, type ReactNode } from "react";
import { Icons } from "@pkmn/img";
import { toId } from "../lib/normalize";
import type { AnalysisFilters } from "../hooks/useAnalysisFilters";
import type { Summary } from "../hooks/useScoutRunner";
import type { MatchupSort } from "../lib/usage";

export type ViewMode = "teams" | "usage" | "matchups" | "moves" | "leads" | "items";

const VIEWS: Array<[ViewMode, string]> = [
  ["teams", "Equipos"],
  ["usage", "Usage"],
  ["matchups", "Contra"],
  ["moves", "Moves"],
  ["leads", "Leads"],
  ["items", "Items"],
];

const MATCHUP_SORTS: Array<[MatchupSort, string]> = [
  ["worst", "Más difícil"],
  ["use", "Frecuencia"],
  ["best", "Más fácil"],
];

interface Props {
  summary: Summary;
  total: number;
  warning?: string;
  view: ViewMode;
  onView: (view: ViewMode) => void;
  filters: AnalysisFilters;
  comboSize: number;
  onComboSize: (size: number) => void;
  matchupComboSize: number;
  onMatchupComboSize: (size: number) => void;
  matchupSort: MatchupSort;
  onMatchupSort: (sort: MatchupSort) => void;
  matchupMinGames: number;
  onMatchupMinGames: (min: number) => void;
  useBank: boolean;
  onUseBank: (v: boolean) => void;
  bankStatus: "idle" | "loading" | "ready" | "error";
  bankMatchedCount: number;
  bankTotalCount: number;
  onNewScout: () => void;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="sidebar-section">
      <h4>{title}</h4>
      {hint && <p className="hint">{hint}</p>}
      {children}
    </div>
  );
}

/** Lista de casillas con conteo (torneos, alts); destildar oculta esos resultados. */
function CheckList({
  items,
  hidden,
  onToggle,
}: {
  items: Array<[string, number]>;
  hidden: Set<string>;
  onToggle: (name: string) => void;
}) {
  return (
    <div className="tournament-list">
      {items.map(([name, count]) => (
        <label key={name} className="tournament-option">
          <input type="checkbox" checked={!hidden.has(name)} onChange={() => onToggle(name)} />
          <span className="tournament-name">{name}</span>
          <span className="tournament-count">{count}</span>
        </label>
      ))}
    </div>
  );
}

/** Slider con marcas debajo (años, tamaño de combo). */
function TickSlider({
  min,
  max,
  value,
  onChange,
  label,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (v: number) => void;
  label: (v: number) => string;
}) {
  return (
    <div className="combo-slider">
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="combo-ticks">
        {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
          <span key={n} className={n === value ? "active" : ""}>
            {label(n)}
          </span>
        ))}
      </div>
    </div>
  );
}

function PokemonFilter({ filters }: { filters: AnalysisFilters }) {
  const [input, setInput] = useState("");
  const add = (value: string) => {
    filters.addPokemon(value);
    setInput("");
  };
  return (
    <>
      <input
        list="species-options"
        value={input}
        placeholder="Ej: Jirachi"
        onChange={(e) => {
          setInput(e.target.value);
          // datalist: al elegir una opción llega el valor completo
          if (filters.allSpecies.some((sp) => toId(sp) === toId(e.target.value))) add(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") add(input);
        }}
      />
      <datalist id="species-options">
        {filters.allSpecies.map((sp) => (
          <option key={sp} value={sp} />
        ))}
      </datalist>
      {filters.pokeFilter.length > 0 && (
        <div className="filter-chips">
          {filters.pokeFilter.map((sp) => (
            <button key={sp} className="chip" onClick={() => filters.removePokemon(sp)} title="Quitar filtro">
              <span style={Icons.getPokemon(sp).css as React.CSSProperties} />
              {sp} ✕
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function AnalysisSidebar({
  summary,
  total,
  warning,
  view,
  onView,
  filters,
  comboSize,
  onComboSize,
  matchupComboSize,
  onMatchupComboSize,
  matchupSort,
  onMatchupSort,
  matchupMinGames,
  onMatchupMinGames,
  useBank,
  onUseBank,
  bankStatus,
  bankMatchedCount,
  bankTotalCount,
  onNewScout,
}: Props) {
  return (
    <aside className="sidebar card">
      <h3>Análisis</h3>
      {warning && (
        <p className="error" role="status">
          {warning}
        </p>
      )}
      <div className="summary">
        {summary.map(({ label, value }) => (
          <div key={label}>
            <span className="label">{label}</span>
            <span>{value}</span>
          </div>
        ))}
        <div>
          <span className="label">Equipos encontrados</span>
          <span>{total}</span>
        </div>
      </div>

      {filters.years.length > 1 && (
        <Section title="Desde el año">
          <TickSlider
            min={filters.minYear}
            max={filters.maxYear}
            value={filters.activeYear}
            onChange={filters.setFromYear}
            label={(y) => String(y).slice(2)}
          />
          <p className="hint">
            {filters.activeYear === filters.minYear
              ? "Mostrando todas las partidas."
              : `Solo partidas desde ${filters.activeYear}.`}
          </p>
        </Section>
      )}

      <Section title="Visualización">
        <div className="segmented view-selector">
          {VIEWS.map(([id, label]) => (
            <button key={id} className={view === id ? "active" : ""} onClick={() => onView(id)}>
              {label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Superbanco de equipos">
        <label className="tournament-option">
          <input type="checkbox" checked={useBank} onChange={() => onUseBank(!useBank)} />
          <span className="tournament-name">Completar con superbanco</span>
        </label>
        <p className="hint">
          {bankStatus === "loading" ? (
            <span className="bank-loading-hint">
              <span className="spinner" /> Consultando APA Scouter, Replay Bank y Sample Teams…
            </span>
          ) : bankStatus === "error" ? (
            "No se pudo consultar el superbanco. Mostrando solo datos confirmados."
          ) : bankStatus === "ready" && bankMatchedCount === 0 ? (
            "Sin coincidencias exactas (6/6) en el superbanco para este scout."
          ) : bankStatus === "ready" && useBank ? (
            `${bankMatchedCount} de ${bankTotalCount} partidas completadas. Lo inferido se marca como "banco" y entra en los %.`
          ) : bankStatus === "ready" ? (
            `Datos del banco ocultos (${bankMatchedCount} disponibles): solo se muestra y calcula lo 100% revelado.`
          ) : (
            "Cruza equipos 6/6 contra APA Scouter, Replay Bank y Sample Teams."
          )}
        </p>
      </Section>

      {filters.alts.length > 1 && (
        <Section title="Alts vistas" hint="Destildá una si sospechás que no es del rival.">
          <CheckList items={filters.alts} hidden={filters.hiddenAlts} onToggle={filters.toggleAlt} />
        </Section>
      )}

      {filters.tournaments.length > 0 && (
        <Section title="Torneos">
          <CheckList
            items={filters.tournaments}
            hidden={filters.hiddenTournaments}
            onToggle={filters.toggleTournament}
          />
        </Section>
      )}

      {view === "teams" && (
        <Section title="Equipos repetidos">
          <label className="tournament-option">
            <input
              type="checkbox"
              checked={filters.groupRepeats}
              onChange={() => filters.setGroupRepeats(!filters.groupRepeats)}
            />
            <span className="tournament-name">Agrupar equipos repetidos</span>
          </label>
          <p className="hint">
            Fusiona lo revelado en todas sus partidas. Usage y Moves siempre cuentan cada partida por separado.
          </p>
        </Section>
      )}

      {view === "teams" && (
        <Section title="Filtrar por Pokémon" hint="Solo se muestran los equipos que contengan todos los elegidos.">
          <PokemonFilter filters={filters} />
        </Section>
      )}

      {view === "usage" && (
        <Section
          title="Tamaño del análisis"
          hint={
            comboSize === 1 ? "Usage de cada Pokémon suelto." : `Usage de combos de ${comboSize} Pokémon usados juntos.`
          }
        >
          <TickSlider min={1} max={6} value={comboSize} onChange={onComboSize} label={String} />
        </Section>
      )}

      {view === "matchups" && (
        <>
          <Section
            title="Tamaño del core"
            hint={
              matchupComboSize === 1
                ? "Rendimiento contra cada Pokémon rival suelto."
                : `Rendimiento contra cores de ${matchupComboSize} Pokémon rivales juntos.`
            }
          >
            <TickSlider min={1} max={6} value={matchupComboSize} onChange={onMatchupComboSize} label={String} />
          </Section>

          <Section
            title="Ordenar por"
            hint={
              matchupSort === "use"
                ? "Más enfrentados primero."
                : "Ponderado por cantidad de partidas para evitar extremos con poca muestra."
            }
          >
            <div className="segmented">
              {MATCHUP_SORTS.map(([id, label]) => (
                <button key={id} className={matchupSort === id ? "active" : ""} onClick={() => onMatchupSort(id)}>
                  {label}
                </button>
              ))}
            </div>
          </Section>

          <Section
            title="Mínimo de partidas"
            hint={
              matchupMinGames === 1
                ? "Mostrando incluso cruces de 1 sola partida."
                : `Solo cruces con al menos ${matchupMinGames} partidas.`
            }
          >
            <TickSlider min={1} max={5} value={matchupMinGames} onChange={onMatchupMinGames} label={String} />
          </Section>
        </>
      )}

      <button className="primary" onClick={onNewScout}>
        Nuevo scouting
      </button>
    </aside>
  );
}
