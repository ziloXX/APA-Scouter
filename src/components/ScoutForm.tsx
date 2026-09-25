import { useState } from "react";
import type { ScoutParams } from "../types";

interface Props {
  onScout: (params: ScoutParams) => void;
}

export function ScoutForm({ onScout }: Props) {
  const [usernames, setUsernames] = useState("");
  const [format, setFormat] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const users = usernames
      .split(/[\n,]/)
      .map((u) => u.trim())
      .filter(Boolean);
    const s = /^\d+$/.test(start.trim()) ? Number(start) : NaN;
    const f = /^\d+$/.test(end.trim()) ? Number(end) : NaN;
    const fmt = format.trim().toLowerCase();

    if (users.length === 0) return setError("Ingresá al menos un username.");
    if (!/^gen\d+[a-z0-9]+$/.test(fmt))
      return setError('La tier debe tener el formato "genXtier", ej: gen7ou.');
    if (!Number.isSafeInteger(s) || !Number.isSafeInteger(f) || s < 1 || f < 1)
      return setError("Inicio y final deben ser números enteros positivos.");
    const range = Math.abs(f - s) + 1;
    if (range > 3000)
      return setError(`El rango tiene ${range.toLocaleString()} replays. Máximo permitido: 3000.`);

    setError(null);
    onScout({ usernames: users, format: fmt, start: s, end: f });
  };

  return (
    <form className="scout-form card" onSubmit={submit}>
      <h2>Scouter de Live Tours</h2>
      <p className="hint">
        Se revisarán todas las replays de smogtours entre el número de inicio y el final,
        buscando partidas jugadas por los usernames indicados.
      </p>

      <label>
        Usernames del rival (separados por coma o salto de línea)
        <textarea
          value={usernames}
          onChange={(e) => setUsernames(e.target.value)}
          placeholder={"Ej:\nBKC\nbkcsalt"}
          rows={3}
        />
      </label>

      <label>
        Tier (formato genXtier)
        <input
          value={format}
          onChange={(e) => setFormat(e.target.value)}
          placeholder="gen7ou"
        />
      </label>

      <div className="row">
        <label>
          Número de inicio
          <input
            value={start}
            onChange={(e) => setStart(e.target.value)}
            placeholder="951180"
            inputMode="numeric"
          />
        </label>
        <label>
          Número final
          <input
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            placeholder="951680"
            inputMode="numeric"
          />
        </label>
      </div>

      {error && <div className="error">{error}</div>}

      <button type="submit" className="primary">
        Scoutear
      </button>
    </form>
  );
}
