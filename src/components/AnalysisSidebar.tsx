import { useState, type ReactNode } from "react";
import { Icons } from "@pkmn/img";
import { toId } from "../lib/normalize";
import type { AnalysisFilters } from "../hooks/useAnalysisFilters";
import type { Summary } from "../hooks/useScoutRunner";

export type ViewMode = "teams" | "usage" | "moves" | "leads" | "items";

const VIEWS: Array<[ViewMode, string]> = [
  ["teams", "Equipos"],
  ["usage", "Usage"],
  ["moves", "Moves"],
  ["leads", "Leads"],
  ["items", "Items"],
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

      <button className="primary" onClick={onNewScout}>
        Nuevo scouting
      </button>
    </aside>
  );
}
