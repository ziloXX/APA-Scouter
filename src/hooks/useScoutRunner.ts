import { useCallback, useEffect, useRef, useState } from "react";
import { scoutLiveTour } from "../lib/scout";
import { scoutSmogon, type SmogonLogEntry } from "../lib/smogonScout";
import { dbApi } from "../lib/apiClient";
import { toId } from "../lib/normalize";
import { reportError } from "../lib/errorReporting";
import { IS_DEMO_MODE } from "../lib/demoMode";
import { DEMO_SCENARIOS, getDemoScenario, type DemoScenarioId } from "../lib/demoData";
import { runDemoLiveTourScout, runDemoSmogonScout, scenarioExists } from "../lib/demoRunner";
import type { ScoutFormPrefill } from "../components/ScoutForm";
import type { SmogonFormPrefill } from "../components/SmogonForm";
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

const initialLivePrefill = (): ScoutFormPrefill => {
  const p = DEMO_SCENARIOS[0].liveTourParams!;
  return { key: 0, usernames: p.usernames.join(", "), format: p.format, start: String(p.start), end: String(p.end) };
};

const initialSmogonPrefill = (): SmogonFormPrefill => {
  const p = DEMO_SCENARIOS[1].smogonParams!;
  return {
    key: 0,
    smogonUser: p.smogonUser,
    alts: p.alts,
    format: p.format,
    from: p.from,
    to: p.to,
    fullRescan: false,
  };
};

/**
 * Ejecución de scouts y la pantalla que corresponde a cada momento. Cada scout
 * tiene su propia señal de cancelación: empezar otro o volver al formulario
 * corta el anterior (incluido un refresco en segundo plano).
 */
export function useScoutRunner(canUse: boolean) {
  const [screen, setScreen] = useState<Screen>("form");
  const [mode, setMode] = useState<Mode>("livetour");
  const [activeDemoId, setActiveDemoId] = useState<DemoScenarioId>("livetour-bkc");
  const [livePrefill, setLivePrefill] = useState<ScoutFormPrefill>(initialLivePrefill);
  const [smogonPrefill, setSmogonPrefill] = useState<SmogonFormPrefill>(initialSmogonPrefill);
  const [progress, setProgress] = useState<ScoutProgress>({ checked: 0, total: 0, found: 0 });
  const [smogonLog, setSmogonLog] = useState<SmogonLogEntry[]>([]);
  const [results, setResults] = useState<ScoutedTeam[]>([]);
  const [summary, setSummary] = useState<Summary>([]);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [scoutError, setScoutError] = useState<string | null>(null);
  /** true mientras el scout cacheado se actualiza en segundo plano */
  const [refreshing, setRefreshing] = useState(false);
  const current = useRef<{ cancelled: boolean }>({ cancelled: false });

  const begin = useCallback(() => {
    current.current.cancelled = true;
    current.current = { cancelled: false };
    return current.current;
  }, []);

  const showAnalysis = useCallback((teams: ScoutedTeam[], rows: Summary) => {
    setResults(teams);
    setSummary(rows);
    setScreen("analysis");
  }, []);

  const fillScenario = useCallback((id: DemoScenarioId) => {
    const scenario = getDemoScenario(id);
    setActiveDemoId(scenario.id);
    setMode(scenario.mode);
    setScoutError(null);
    if (scenario.liveTourParams) {
      const p = scenario.liveTourParams;
      setLivePrefill((prev) => ({
        key: prev.key + 1,
        usernames: p.usernames.join(", "),
        format: p.format,
        start: String(p.start),
        end: String(p.end),
      }));
    } else if (scenario.smogonParams) {
      const p = scenario.smogonParams;
      setSmogonPrefill((prev) => ({ key: prev.key + 1, ...p, fullRescan: Boolean(p.fullRescan) }));
    }
  }, []);

  const startLiveTour = useCallback(
    async (p: ScoutParams) => {
      const run = begin();
      setScoutError(null);
      setScreen("scouting-livetour");
      setProgress({ checked: 0, total: Math.abs(p.end - p.start) + 1, found: 0 });
      try {
        const teams = IS_DEMO_MODE
          ? await runDemoLiveTourScout(p, (v) => !run.cancelled && setProgress(v), run)
          : await scoutLiveTour(p, (v) => !run.cancelled && setProgress(v), run);
        if (IS_DEMO_MODE) setActiveDemoId("livetour-bkc");
        if (!run.cancelled) showAnalysis(teams, liveTourSummary(p));
      } catch (error) {
        if (run.cancelled) return;
        if (!IS_DEMO_MODE) reportError("livetour-scout", error, `${p.format} ${p.start}-${p.end}`);
        setScoutError(error instanceof Error ? error.message : "No se pudo completar el scout.");
        setScreen("form");
      }
    },
    [begin, showAnalysis],
  );

  const startSmogon = useCallback(
    async (p: SmogonScoutParams) => {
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
      const onCached = (cached: ScoutedTeam[]) => {
        if (run.cancelled) return;
        showAnalysis(cached, smogonSummary(p));
        setRefreshing(true);
      };
      if (IS_DEMO_MODE) {
        try {
          const { scenarioId, teams } = await runDemoSmogonScout(p, log, run, onCached);
          if (run.cancelled) return;
          setActiveDemoId(scenarioId);
          showAnalysis(teams, smogonSummary(p));
          setRefreshing(false);
        } catch (error) {
          if (run.cancelled) return;
          setRefreshing(false);
          setScoutError(message(error));
          setScreen("form");
        }
        return;
      }
      try {
        const teams = await scoutSmogon(p, log, run, onCached);
        if (run.cancelled) return;
        showAnalysis(teams, smogonSummary(p));
        setRefreshing(false);
        if (warnings.length > 0) return reportError("smogon-scout-incomplete", warnings.join(" · "), context);
        try {
          await dbApi("/shared", {
            kind: "smogon",
            smogonId: toId(p.smogonUser),
            format: p.format,
            summary: smogonSummary(p),
            results: teams,
          });
        } catch (error) {
          reportError("smogon-share", error, context);
          log({ text: `No se pudo actualizar el enlace compartido: ${message(error)}`, kind: "info" });
        }
      } catch (error) {
        if (run.cancelled) return;
        reportError("smogon-scout", error, context);
        setRefreshing(false);
        log({ text: message(error), kind: "warn" });
      }
    },
    [begin, showAnalysis],
  );

  const runDemoScenario = useCallback(
    (id: DemoScenarioId) => {
      if (!IS_DEMO_MODE) return;
      fillScenario(id);
      const scenario = getDemoScenario(id);
      if (scenario.liveTourParams) void startLiveTour(scenario.liveTourParams);
      else if (scenario.smogonParams) void startSmogon(scenario.smogonParams);
    },
    [fillScenario, startLiveTour, startSmogon],
  );

  // Scout compartido: #/scout/<token> en producción, o #/demo/<id> en demo
  useEffect(() => {
    if (!canUse) return;
    if (IS_DEMO_MODE) {
      const demoHash = location.hash.match(/^#\/demo\/([a-z0-9-]+)/)?.[1];
      if (scenarioExists(demoHash)) runDemoScenario(demoHash);
      return;
    }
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
  }, [canUse, runDemoScenario, showAnalysis]);

  const cancelScout = () => {
    current.current.cancelled = true;
    setScreen("form");
  };

  const newScout = () => {
    current.current.cancelled = true;
    history.replaceState(null, "", location.pathname);
    setSharedError(null);
    setRefreshing(false);
    setScreen("form");
  };

  return {
    screen,
    mode,
    setMode,
    activeDemoId,
    livePrefill,
    smogonPrefill,
    fillScenario,
    runDemoScenario,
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
