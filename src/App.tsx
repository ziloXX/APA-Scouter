import { useEffect, useRef, useState } from "react";
import { ScoutForm } from "./components/ScoutForm";
import { SmogonForm } from "./components/SmogonForm";
import { ScoutingScreen } from "./components/ScoutingScreen";
import { SmogonScoutingScreen } from "./components/SmogonScoutingScreen";
import { Analysis } from "./components/Analysis";
import { scoutLiveTour } from "./lib/scout";
import { scoutSmogon, type SmogonLogEntry } from "./lib/smogonScout";
import type { ScoutedTeam, ScoutParams, ScoutProgress, SmogonScoutParams } from "./types";

type Screen = "form" | "scouting-livetour" | "scouting-smogon" | "analysis";
type Mode = "livetour" | "smogon";

function Logo({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className={"logo-fallback " + (className ?? "")}>
        APA <span className="accent">Scouter</span>
      </span>
    );
  }
  return (
    <img
      className={className}
      src="/logo.png"
      alt="Escudo de la comunidad APA"
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("form");
  const [mode, setMode] = useState<Mode>("livetour");
  const [progress, setProgress] = useState<ScoutProgress>({ checked: 0, total: 0, found: 0 });
  const [smogonLog, setSmogonLog] = useState<SmogonLogEntry[]>([]);
  const [results, setResults] = useState<ScoutedTeam[]>([]);
  const [summary, setSummary] = useState<Array<{ label: string; value: string }>>([]);
  const cancelRef = useRef<{ cancelled: boolean }>({ cancelled: false });
  const [sharedError, setSharedError] = useState(false);
  const [locked, setLocked] = useState(false);
  const [keyInput, setKeyInput] = useState("");

  // En producción el server exige la clave de la comunidad: si falta, bloquear
  useEffect(() => {
    fetch("/api/ping")
      .then((r) => {
        if (r.status === 401) setLocked(true);
      })
      .catch(() => {});
  }, []);

  const unlock = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("apa-key", keyInput.trim());
    location.reload();
  };

  // Scout compartido: si la URL trae #/scout/<token>, cargarlo desde la base
  useEffect(() => {
    const m = location.hash.match(/^#\/scout\/([A-Za-z0-9]+)/);
    if (!m) return;
    (async () => {
      try {
        const res = await fetch(`/api/db/shared/${m[1]}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setResults(data.results);
        setSummary(data.summary);
        setScreen("analysis");
      } catch {
        history.replaceState(null, "", location.pathname);
        setSharedError(true);
      }
    })();
  }, []);

  const newScout = () => {
    history.replaceState(null, "", location.pathname);
    setSharedError(false);
    setScreen("form");
  };

  const startLiveTour = async (p: ScoutParams) => {
    setScreen("scouting-livetour");
    setProgress({ checked: 0, total: Math.abs(p.end - p.start) + 1, found: 0 });
    cancelRef.current = { cancelled: false };

    const teams = await scoutLiveTour(p, setProgress, cancelRef.current);
    if (cancelRef.current.cancelled) return;
    setResults(teams);
    setSummary([
      { label: "Rival", value: p.usernames.join(", ") },
      { label: "Tier", value: p.format },
      {
        label: "Rango",
        value: `${Math.min(p.start, p.end)} – ${Math.max(p.start, p.end)}`,
      },
    ]);
    setScreen("analysis");
  };

  const startSmogon = async (p: SmogonScoutParams) => {
    setScreen("scouting-smogon");
    setSmogonLog([]);
    cancelRef.current = { cancelled: false };

    try {
      const teams = await scoutSmogon(
        p,
        (entry) => setSmogonLog((prev) => [...prev, entry]),
        cancelRef.current
      );
      if (cancelRef.current.cancelled) return;
      const alts = [...new Set(teams.map((t) => t.playerName))];
      setResults(teams);
      setSummary([
        { label: "Rival (Smogon)", value: p.smogonUser },
        { label: "Tier", value: p.format },
        ...(p.from || p.to
          ? [{ label: "Fechas", value: `${p.from || "…"} → ${p.to || "hoy"}` }]
          : []),
        ...(alts.length > 0 ? [{ label: "Alts vistas", value: alts.join(", ") }] : []),
      ]);
      setScreen("analysis");
    } catch (e) {
      if (cancelRef.current.cancelled) return;
      setSmogonLog((prev) => [
        ...prev,
        { text: e instanceof Error ? e.message : String(e), kind: "warn" },
      ]);
    }
  };

  const cancelScout = () => {
    cancelRef.current.cancelled = true;
    setScreen("form");
  };

  if (locked) {
    return (
      <div className="app">
        <div className="sun-rays" aria-hidden />
        <div className="hero">
          <Logo className="hero-logo" />
          <form className="scout-form card" onSubmit={unlock}>
            <h2>Acceso a APA Scouter</h2>
            <p className="hint">
              Esta herramienta es de la comunidad APA. Ingresá la clave compartida para usarla.
            </p>
            <label>
              Clave de acceso
              <input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                autoFocus
              />
            </label>
            <button type="submit" className="primary" disabled={!keyInput.trim()}>
              Entrar
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="sun-rays" aria-hidden />

      <header className="app-header">
        <Logo className="header-logo" />
        <div className="header-text">
          <span className="header-title">Scouter</span>
          <span className="subtitle">Scouting de replays · Comunidad APA</span>
        </div>
        <div className="flag-ribbon" aria-hidden />
      </header>

      {screen === "form" && (
        <div className="hero">
          <Logo className="hero-logo" />
          {sharedError && (
            <div className="error">El scout compartido no existe o fue eliminado.</div>
          )}
          <div className="mode-tabs">
            <button
              className={mode === "livetour" ? "active" : ""}
              onClick={() => setMode("livetour")}
            >
              Live Tours
            </button>
            <button
              className={mode === "smogon" ? "active" : ""}
              onClick={() => setMode("smogon")}
            >
              Smogon
            </button>
          </div>
          {mode === "livetour" ? (
            <ScoutForm onScout={startLiveTour} />
          ) : (
            <SmogonForm onScout={startSmogon} />
          )}
        </div>
      )}
      {screen === "scouting-livetour" && (
        <ScoutingScreen progress={progress} onCancel={cancelScout} />
      )}
      {screen === "scouting-smogon" && (
        <SmogonScoutingScreen log={smogonLog} onCancel={cancelScout} />
      )}
      {screen === "analysis" && (
        <Analysis results={results} summary={summary} onNewScout={newScout} />
      )}
    </div>
  );
}
