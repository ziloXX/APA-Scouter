import { useEffect, useState } from "react";
import { IS_DEMO_MODE } from "../lib/demoMode";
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
      <p className="hint">
        {IS_DEMO_MODE
          ? "Consultando replays reales en vivo desde Pokémon Showdown…"
          : "La búsqueda es profunda, puede tardar unos minutos."}
      </p>
      <div className="smogon-phases">
        {IS_DEMO_MODE && log.length > 0 ? (
          log.map((entry, idx) => (
            <div key={idx} className={"phase-line" + (entry.kind === "warn" ? " log-warn" : "")}>
              {idx === log.length - 1 && entry.kind !== "warn" ? (
                <span className="spinner" />
              ) : (
                <span className="phase-check">{entry.kind === "warn" ? "⚠" : "✓"}</span>
              )}
              <span>{entry.text}</span>
            </div>
          ))
        ) : (
          <div className="phase-line">
            <span className="spinner" /> {MESSAGES[msgIndex]}
          </div>
        )}
        {!IS_DEMO_MODE && hasWarn && (
          <div className="phase-line log-warn">
            ⚠ Una parte de la búsqueda tuvo problemas; el resultado podría estar incompleto.
          </div>
        )}
      </div>
      <button onClick={onCancel}>Cancelar</button>
    </div>
  );
}
