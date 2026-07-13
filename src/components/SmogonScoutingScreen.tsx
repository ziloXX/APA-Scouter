import type { SmogonLogEntry } from "../lib/smogonScout";

interface Props {
  log: SmogonLogEntry[];
  onCancel: () => void;
}

export function SmogonScoutingScreen({ log, onCancel }: Props) {
  // Solo mostramos los títulos de fase (y avisos importantes), sin el detalle
  const phases = log.filter((e) => e.kind === "phase");
  const warns = log.filter((e) => e.kind === "warn");

  return (
    <div className="card scouting-screen smogon-log-screen">
      <h2>Scouteando en Smogon…</h2>
      <p className="hint">
        El buscador del foro limita la frecuencia de consultas, así que esto puede tardar
        unos minutos.
      </p>
      <div className="smogon-phases">
        {phases.map((entry, i) => (
          <div key={i} className="phase-line">
            {i < phases.length - 1 ? (
              <span className="phase-check">✓</span>
            ) : (
              <span className="spinner" />
            )}
            {entry.text}
          </div>
        ))}
        {phases.length === 0 && (
          <div className="phase-line">
            <span className="spinner" /> Iniciando…
          </div>
        )}
        {warns.map((entry, i) => (
          <div key={"w" + i} className="phase-line log-warn">
            ⚠ {entry.text}
          </div>
        ))}
      </div>
      <button onClick={onCancel}>Cancelar</button>
    </div>
  );
}
