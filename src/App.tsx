import { useEffect, useRef, useState } from "react";
import { ScoutForm } from "./components/ScoutForm";
import { SmogonForm } from "./components/SmogonForm";
import { ScoutingScreen } from "./components/ScoutingScreen";
import { SmogonScoutingScreen } from "./components/SmogonScoutingScreen";
import { Analysis } from "./components/Analysis";
import { scoutLiveTour } from "./lib/scout";
import { scoutSmogon, type SmogonLogEntry } from "./lib/smogonScout";
import { dbApi } from "./lib/scoutCache";
import { toId } from "./lib/normalize";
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
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [accessChecked, setAccessChecked] = useState(false);
  const [scoutError, setScoutError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  /** true mientras el scout cacheado se actualiza en segundo plano */
  const [refreshing, setRefreshing] = useState(false);

  // En producción el server exige la clave de la comunidad: si falta, bloquear
  useEffect(() => {
    fetch("/api/access")
      .then((r) => {
        if (r.status === 401) setLocked(true);
      })
      .catch(() => {})
      .finally(() => setAccessChecked(true));
  }, []);

  const unlock = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("apa-key", keyInput.trim());
    location.reload();
  };

  // Scout compartido: si la URL trae #/scout/<token>, cargarlo desde la base
  useEffect(() => {
    if (!accessChecked || locked) return;
    const m = location.hash.match(/^#\/scout\/([A-Za-z0-9]+)/);
    if (!m) return;
    (async () => {
      try {
        const res = await fetch(`/api/db/shared/${m[1]}`);
        const data = await res.json();
        if (data.canonicalToken && data.canonicalToken !== m[1]) {
          history.replaceState(null, "", `${location.pathname}#/scout/${data.canonicalToken}`);
        }
        if (!res.ok) {
          if (data.pending) {
            setMode("smogon");
            setSharedError(data.error);
            return;
          }
          throw new Error(data.error);
        }
        setMode(data.kind === "livetour" ? "livetour" : "smogon");
        setResults(data.results);
        setSummary(data.summary);
        setScreen("analysis");
      } catch {
        history.replaceState(null, "", location.pathname);
        setSharedError("El scout compartido no existe o fue eliminado.");
      }
    })();
  }, [accessChecked, locked]);

  const newScout = () => {
    cancelRef.current.cancelled = true; // frenar cualquier refresco en segundo plano
    history.replaceState(null, "", location.pathname);
    setSharedError(null);
    setRefreshing(false);
    setScreen("form");
  };

  const startLiveTour = async (p: ScoutParams) => {
    setScoutError(null);
    setScreen("scouting-livetour");
    setProgress({ checked: 0, total: Math.abs(p.end - p.start) + 1, found: 0 });
    cancelRef.current = { cancelled: false };
    const run = cancelRef.current;
    let teams: ScoutedTeam[];
    try {
      teams = await scoutLiveTour(p, (value) => { if (!run.cancelled) setProgress(value); }, run);
    } catch (error) {
      if (run.cancelled) return;
      setScoutError(error instanceof Error ? error.message : "No se pudo completar el scout.");
      setScreen("form");
      return;
    }
    if (run.cancelled) return;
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

  const smogonSummary = (p: SmogonScoutParams, _teams: ScoutedTeam[]) => [
    { label: "Rival (Smogon)", value: p.smogonUser },
    { label: "Tier", value: p.format },
    ...(p.from || p.to
      ? [{ label: "Fechas", value: `${p.from || "…"} → ${p.to || "hoy"}` }]
      : []),
  ];

  const startSmogon = async (p: SmogonScoutParams) => {
    setScoutError(null);
    setScreen("scouting-smogon");
    setSmogonLog([]);
    setRefreshing(false);
    cancelRef.current = { cancelled: false };
    const run = cancelRef.current;
    let hadWarning = false;

    try {
      const teams = await scoutSmogon(
        p,
        (entry) => {
          if (entry.kind === "warn") hadWarning = true;
          if (!run.cancelled) setSmogonLog((prev) => [...prev, entry]);
        },
        run,
        // Scout ya cacheado: mostrar el análisis AL INSTANTE y seguir
        // buscando novedades en segundo plano
        (cached) => {
          if (run.cancelled) return;
          setResults(cached);
          setSummary(smogonSummary(p, cached));
          setRefreshing(true);
          setScreen("analysis");
        }
      );
      if (run.cancelled) return;
      setResults(teams);
      setSummary(smogonSummary(p, teams));
      setRefreshing(false);
      setScreen("analysis");
      if (!hadWarning) {
        try {
          await dbApi("/shared", {
            kind: "smogon", smogonId: toId(p.smogonUser), format: p.format,
            summary: smogonSummary(p, teams), results: teams,
          });
        } catch (error) {
          if (!run.cancelled) setSmogonLog((prev) => [...prev, {
            text: `No se pudo actualizar el enlace compartido: ${error instanceof Error ? error.message : String(error)}`,
            kind: "warn",
          }]);
        }
      }
    } catch (e) {
      if (run.cancelled) return;
      setRefreshing(false);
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

  if (!accessChecked) return <div className="app"><p>Comprobando acceso…</p></div>;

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
          <small className="creator-credit">Creado por ziloXX</small>
        </div>
        <div className="flag-ribbon" aria-hidden />
      </header>

      {screen === "form" && (
        <div className="hero">
          <Logo className="hero-logo" />
          {sharedError && (
            <div className="error">{sharedError}</div>
          )}
          {scoutError && <div className="error" role="alert">{scoutError}</div>}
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
        <Analysis
          results={results}
          summary={summary}
          refreshing={refreshing}
          mode={mode}
          warning={mode === "smogon" && smogonLog.some((entry) => entry.kind === "warn")
            ? "Una parte de la búsqueda tuvo problemas. Estos resultados pueden estar incompletos; reintentá el scout."
            : undefined}
          onNewScout={newScout}
        />
      )}
    </div>
  );
}
