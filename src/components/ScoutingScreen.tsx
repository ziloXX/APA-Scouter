import type { ScoutProgress } from "../types";

interface Props {
  progress: ScoutProgress;
  onCancel: () => void;
}

export function ScoutingScreen({ progress, onCancel }: Props) {
  const pct = progress.total > 0 ? Math.round((progress.checked / progress.total) * 100) : 0;
  return (
    <div className="card scouting-screen">
      <h2>Scouteando…</h2>
      <div className="progress-bar">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <p>
        {progress.checked.toLocaleString()} / {progress.total.toLocaleString()} replays revisadas
        ({pct}%)
      </p>
      <p className="found-count">
        Partidas del rival encontradas: <strong>{progress.found}</strong>
      </p>
      <button onClick={onCancel}>Cancelar</button>
    </div>
  );
}
