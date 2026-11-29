import { useEffect } from "react";
import { ScoutForm } from "./components/ScoutForm";
import { SmogonForm } from "./components/SmogonForm";
import { ScoutingScreen } from "./components/ScoutingScreen";
import { SmogonScoutingScreen } from "./components/SmogonScoutingScreen";
import { Analysis } from "./components/Analysis";
import { AccessScreen } from "./components/AccessScreen";
import { AdminPanel } from "./components/AdminPanel";
import { AppHeader } from "./components/AppHeader";
import { Logo } from "./components/Logo";
import { useAccount } from "./hooks/useAccount";
import { useAdminRoute } from "./hooks/useAdminRoute";
import { useScoutRunner } from "./hooks/useScoutRunner";
import { listenForCalcLink } from "./lib/calcLink";
import { DEMO_SCENARIOS } from "./lib/demoData";
import { IS_DEMO_MODE } from "./lib/demoMode";

const INCOMPLETE_WARNING =
  "Una parte de la búsqueda tuvo problemas. Estos resultados pueden estar incompletos; reintentá el scout.";

export default function App() {
  const account = useAccount();
  const admin = useAdminRoute();
  const scout = useScoutRunner(account.canUse);

  // Con la cuenta aprobada, APACalc (si está instalada) puede pedir su clave para leer el banco de equipos
  useEffect(() => (account.canUse && !IS_DEMO_MODE ? listenForCalcLink() : undefined), [account.canUse]);

  if (account.loading)
    return (
      <div className="app">
        <p>Comprobando acceso…</p>
      </div>
    );

  if (!account.canUse) {
    return (
      <AccessScreen
        me={account.me}
        loadFailed={account.loadFailed}
        notice={account.loginNotice}
        logo={<Logo className="hero-logo" />}
        onRetry={() => void account.reload()}
        onLogout={() => void account.logout()}
      />
    );
  }

  const user = account.me?.user ?? null;
  const showAdmin = admin.open && account.isAdmin;

  return (
    <div className="app">
      <div className="sun-rays" aria-hidden />
      <AppHeader
        user={user}
        isAdmin={account.isAdmin}
        adminOpen={showAdmin}
        pending={account.me?.pendingCount ?? 0}
        onToggleAdmin={admin.toggle}
        onLogout={() => void account.logout()}
      />

      {IS_DEMO_MODE && (
        <div className="demo-banner card" role="region" aria-label="Modo demo">
          <div className="demo-banner-text">
            <strong>Modo Demo interactivo</strong>
            <span>Casos reales con replays de Pokémon Showdown (búsqueda libre exclusiva de APA)</span>
          </div>
          {scout.screen !== "form" && (
            <div className="demo-banner-actions">
              {scout.screen === "analysis" &&
                DEMO_SCENARIOS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className={scout.activeDemoId === sc.id ? "active" : undefined}
                    onClick={() => scout.runDemoScenario(sc.id)}
                  >
                    {sc.badge}
                  </button>
                ))}
              <button type="button" onClick={scout.newScout}>
                Ver casos guiados
              </button>
            </div>
          )}
        </div>
      )}

      {showAdmin && user && <AdminPanel me={user} onPendingChange={account.setPendingCount} />}

      {/* Oculto (no desmontado) mientras se usa el panel: conserva el scout y sus filtros */}
      <div hidden={showAdmin}>
        {scout.screen === "form" && (
          <div className="hero">
            <Logo className="hero-logo" />

            {IS_DEMO_MODE && (
              <section className="demo-scenarios" aria-label="Casos reales de demostración">
                {DEMO_SCENARIOS.map((sc) => (
                  <article
                    key={sc.id}
                    className={"demo-scenario-card card" + (scout.activeDemoId === sc.id ? " active" : "")}
                  >
                    <span className="demo-scenario-badge">{sc.badge}</span>
                    <h3>{sc.title}</h3>
                    <p className="hint">{sc.description}</p>
                    <div className="demo-scenario-actions">
                      <button type="button" onClick={() => scout.fillScenario(sc.id)}>
                        Rellenar formulario
                      </button>
                      <button type="button" className="primary" onClick={() => scout.runDemoScenario(sc.id)}>
                        Probar ahora →
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            )}

            {scout.sharedError && <div className="error">{scout.sharedError}</div>}
            {scout.scoutError && (
              <div className="error" role="alert">
                {scout.scoutError}
              </div>
            )}
            <div className="mode-tabs">
              <button className={scout.mode === "livetour" ? "active" : ""} onClick={() => scout.setMode("livetour")}>
                Live Tours
              </button>
              <button className={scout.mode === "smogon" ? "active" : ""} onClick={() => scout.setMode("smogon")}>
                Smogon
              </button>
            </div>
            {scout.mode === "livetour" ? (
              <ScoutForm onScout={scout.startLiveTour} prefill={IS_DEMO_MODE ? scout.livePrefill : undefined} />
            ) : (
              <SmogonForm onScout={scout.startSmogon} prefill={IS_DEMO_MODE ? scout.smogonPrefill : undefined} />
            )}
          </div>
        )}
        {scout.screen === "scouting-livetour" && (
          <ScoutingScreen progress={scout.progress} onCancel={scout.cancelScout} />
        )}
        {scout.screen === "scouting-smogon" && (
          <SmogonScoutingScreen log={scout.smogonLog} onCancel={scout.cancelScout} />
        )}
        {scout.screen === "analysis" && (
          <Analysis
            mode={scout.mode}
            results={scout.results}
            summary={scout.summary}
            refreshing={scout.refreshing}
            demoPresetId={scout.activeDemoId}
            warning={
              scout.mode !== "smogon"
                ? undefined
                : scout.smogonLog.some((entry) => entry.kind === "warn")
                  ? INCOMPLETE_WARNING
                  : scout.smogonLog
                      .filter((entry) => entry.kind === "notice")
                      .map((entry) => entry.text)
                      .join(" ") || undefined
            }
            onNewScout={scout.newScout}
          />
        )}
      </div>
    </div>
  );
}
