import { useEffect, useRef, useState } from "react";
import { scoutLiveTour } from "../lib/scout";
import { scoutSmogon, type SmogonLogEntry } from "../lib/smogonScout";
import { dbApi } from "../lib/apiClient";
import { toId } from "../lib/normalize";
import { reportError } from "../lib/errorReporting";
import type { ScoutedTeam, ScoutParams, ScoutProgress, SmogonScoutParams } from "../types";

export type Screen = "form" | "scouting-livetour" | "scouting-smogon" | "analysis";
export type Mode = "livetour" | "smogon";
export type Summary = Array<{ label: string; value: string }>;

const smogonSummary = (p: SmogonScoutParams): Summary => [
  { label: "Rival (Smogon)", value: p.smogonUser },
  { label: "Tier", value: p.format },
  ...(p.from || p.to ? [{ label: "Fechas", value: `${p.from || "…"} → ${p.to || "hoy"}` }] : []),
];

const liveTourSummary = (p: ScoutParams): Summary => [
  { label: "Rival", value: p.usernames.join(", ") },
  { label: "Tier", value: p.format },
  { label: "Rango", value: `${Math.min(p.start, p.end)} – ${Math.max(p.start, p.end)}` },
];

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Ejecución de scouts y la pantalla que corresponde a cada momento. Cada scout
 * tiene su propia señal de cancelación: empezar otro o volver al formulario
 * corta el anterior (incluido un refresco en segundo plano).
 */
export function useScoutRunner(canUse: boolean) {
  const [screen, setScreen] = useState<Screen>("form");
  const [mode, setMode] = useState<Mode>("livetour");
  const [progress, setProgress] = useState<ScoutProgress>({ checked: 0, total: 0, found: 0 });
  const [smogonLog, setSmogonLog] = useState<SmogonLogEntry[]>([]);
  const [results, setResults] = useState<ScoutedTeam[]>([]);
  const [summary, setSummary] = useState<Summary>([]);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [scoutError, setScoutError] = useState<string | null>(null);
  /** true mientras el scout cacheado se actualiza en segundo plano */
  const [refreshing, setRefreshing] = useState(false);
  const current = useRef<{ cancelled: boolean }>({ cancelled: false });

  const begin = () => {
    current.current.cancelled = true;
    current.current = { cancelled: false };
    return current.current;
  };

  const showAnalysis = (teams: ScoutedTeam[], rows: Summary) => {
    setResults(teams);
    setSummary(rows);
    setScreen("analysis");
  };

  // Scout compartido: si la URL trae #/scout/<token>, cargarlo desde la base
  useEffect(() => {
    if (!canUse) return;
    const token = location.hash.match(/^#\/scout\/([A-Za-z0-9]+)/)?.[1];
    if (!token) return;
    (async () => {
      try {
        const res = await fetch(`/api/db/shared/${token}`);
        const data = await res.json();
        if (data.canonicalToken && data.canonicalToken !== token) {
          history.replaceState(null, "", `${location.pathname}#/scout/${data.canonicalToken}`);
        }
        if (!res.ok) {
          if (!data.pending) throw new Error(data.error);
          setMode("smogon");
          setSharedError(data.error);
          return;
        }
        setMode(data.kind === "livetour" ? "livetour" : "smogon");
        showAnalysis(data.results, data.summary);
      } catch {
        history.replaceState(null, "", location.pathname);
        setSharedError("El scout compartido no existe o fue eliminado.");
      }
    })();
  }, [canUse]);

  const startLiveTour = async (p: ScoutParams) => {
    const run = begin();
    setScoutError(null);
    setScreen("scouting-livetour");
    setProgress({ checked: 0, total: Math.abs(p.end - p.start) + 1, found: 0 });
    try {
      const teams = await scoutLiveTour(
        p,
        (value) => {
          if (!run.cancelled) setProgress(value);
        },
        run,
      );
      if (!run.cancelled) showAnalysis(teams, liveTourSummary(p));
    } catch (error) {
      if (run.cancelled) return;
      reportError("livetour-scout", error, `${p.format} ${p.start}-${p.end}`);
      setScoutError(error instanceof Error ? error.message : "No se pudo completar el scout.");
      setScreen("form");
    }
  };

  const startSmogon = async (p: SmogonScoutParams) => {
    const run = begin();
    setScoutError(null);
    setScreen("scouting-smogon");
    setSmogonLog([]);
    setRefreshing(false);
    const warnings: string[] = [];
    const context = `${p.smogonUser} ${p.format}`;
    const log = (entry: SmogonLogEntry) => {
      if (entry.kind === "warn") warnings.push(entry.text);
      if (!run.cancelled) setSmogonLog((prev) => [...prev, entry]);
    };
    try {
      const teams = await scoutSmogon(p, log, run, (cached) => {
        // Scout ya cacheado: el análisis se ve AL INSTANTE y las novedades llegan después
        if (run.cancelled) return;
        showAnalysis(cached, smogonSummary(p));
        setRefreshing(true);
      });
      if (run.cancelled) return;
      showAnalysis(teams, smogonSummary(p));
      setRefreshing(false);
      // Un scout con problemas no pisa el link compartido de uno completo
      if (warnings.length > 0) {
        reportError("smogon-scout-incomplete", warnings.join(" · "), context);
        return;
      }
      try {
        await dbApi("/shared", {
          kind: "smogon",
          smogonId: toId(p.smogonUser),
          format: p.format,
          summary: smogonSummary(p),
          results: teams,
        });
      } catch (error) {
        // No afecta los resultados: no dispara el aviso de búsqueda incompleta
        reportError("smogon-share", error, context);
        log({ text: `No se pudo actualizar el enlace compartido: ${message(error)}`, kind: "info" });
      }
    } catch (error) {
      if (run.cancelled) return;
      reportError("smogon-scout", error, context);
      setRefreshing(false);
      log({ text: message(error), kind: "warn" });
    }
  };

  const cancelScout = () => {
    current.current.cancelled = true;
    setScreen("form");
  };

  const newScout = () => {
    current.current.cancelled = true; // frena cualquier refresco en segundo plano
    history.replaceState(null, "", location.pathname);
    setSharedError(null);
    setRefreshing(false);
    setScreen("form");
  };

  return {
    screen,
    mode,
    setMode,
    progress,
    smogonLog,
    results,
    summary,
    sharedError,
    scoutError,
    refreshing,
    startLiveTour,
    startSmogon,
    cancelScout,
    newScout,
  };
}
