import { useEffect, useState } from "react";
import type { SmogonScoutParams } from "../types";

export interface SmogonFormPrefill {
  key: number;
  smogonUser: string;
  alts: string[];
  format: string;
  from: string;
  to: string;
  fullRescan: boolean;
}

interface Props {
  onScout: (params: SmogonScoutParams) => void;
  prefill?: SmogonFormPrefill;
}

export function SmogonForm({ onScout, prefill }: Props) {
  const [smogonUser, setSmogonUser] = useState(prefill?.smogonUser ?? "");
  const [altInput, setAltInput] = useState("");
  const [alts, setAlts] = useState<string[]>(prefill?.alts ?? []);
  const [format, setFormat] = useState(prefill?.format ?? "");
  const [from, setFrom] = useState(prefill?.from ?? "");
  const [to, setTo] = useState(prefill?.to ?? "");
  const [fullRescan, setFullRescan] = useState(prefill?.fullRescan ?? false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!prefill) return;
    setSmogonUser(prefill.smogonUser);
    setAltInput("");
    setAlts(prefill.alts);
    setFormat(prefill.format);
    setFrom(prefill.from);
    setTo(prefill.to);
    setFullRescan(prefill.fullRescan);
    setError(null);
  }, [prefill]);

  const addAlt = () => {
    const alt = altInput.trim();
    if (alt && !alts.includes(alt)) setAlts([...alts, alt]);
    setAltInput("");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const fmt = format.trim().toLowerCase();
    if (!smogonUser.trim()) return setError("Ingresá el nombre de usuario en Smogon.");
    if (from && to && from > to) return setError("La fecha desde no puede ser posterior a hasta.");
    if (!/^gen\d+[a-z0-9]+$/.test(fmt)) return setError('La tier debe tener el formato "genXtier", ej: gen3lc.');
    setError(null);
    onScout({ smogonUser: smogonUser.trim(), alts, format: fmt, from, to, fullRescan });
  };

  return (
    <form className="scout-form card" onSubmit={submit}>
      <h2>Smogon Scouter</h2>
      <p className="hint">
        Busca las replays que el rival publicó en el foro de Smogon (incluidas las privadas), reconstruye sus torneos
        para encontrar también sus derrotas, detecta sus alts y las barre por la API pública de Showdown.
      </p>

      <label>
        Nombre en Smogon
        <input value={smogonUser} onChange={(e) => setSmogonUser(e.target.value)} placeholder="Raichy" />
      </label>

      <label>
        Alts en Showdown (opcional)
        <div className="alt-input-row">
          <input
            value={altInput}
            onChange={(e) => setAltInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAlt();
              }
            }}
            placeholder="Escribí una alt y presioná Enter"
          />
          <button type="button" onClick={addAlt} disabled={!altInput.trim()}>
            Agregar
          </button>
        </div>
      </label>
      {alts.length > 0 && (
        <div className="filter-chips">
          {alts.map((alt) => (
            <button
              key={alt}
              type="button"
              className="chip"
              onClick={() => setAlts(alts.filter((a) => a !== alt))}
              title="Quitar alt"
            >
              {alt} ✕
            </button>
          ))}
        </div>
      )}

      <label>
        Tier (formato genXtier)
        <input value={format} onChange={(e) => setFormat(e.target.value)} placeholder="gen3lc" />
      </label>

      <div className="row">
        <label>
          Desde (opcional)
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Hasta (opcional)
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <label className="tournament-option rescan-option">
        <input type="checkbox" checked={fullRescan} onChange={(e) => setFullRescan(e.target.checked)} />
        <span className="tournament-name">Re-scoutear todo (ignorar lo guardado de scouts anteriores)</span>
      </label>

      {error && <div className="error">{error}</div>}

      <button type="submit" className="primary">
        Scoutear
      </button>
    </form>
  );
}
