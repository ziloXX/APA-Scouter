import { useEffect, useState } from "react";
import type { SmogonLogEntry } from "../lib/smogonScout";

interface Props {
  log: SmogonLogEntry[];
  onCancel: () => void;
}

// Mensajes genéricos: no revelan la lógica interna del scouter
const MESSAGES = [
  "Recopilando información…",
  "Procesando datos…",
  "Analizando resultados…",
  "Esto puede tardar unos minutos…",
];

export function SmogonScoutingScreen({ log, onCancel }: Props) {
  const [msgIndex, setMsgIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setMsgIndex((i) => (i + 1) % MESSAGES.length), 5000);
    return () => clearInterval(id);
  }, []);

  const hasWarn = log.some((e) => e.kind === "warn");

  return (
    <div className="card scouting-screen smogon-log-screen">
      <h2>Scouteando…</h2>
      <p className="hint">La búsqueda es profunda, puede tardar unos minutos.</p>
      <div className="smogon-phases">
        <div className="phase-line">
          <span className="spinner" /> {MESSAGES[msgIndex]}
        </div>
        {hasWarn && (
          <div className="phase-line log-warn">
            ⚠ Una parte de la búsqueda tuvo problemas; el resultado podría estar incompleto.
          </div>
        )}
      </div>
      <button onClick={onCancel}>Cancelar</button>
    </div>
  );
}
