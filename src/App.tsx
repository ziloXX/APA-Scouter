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

const INCOMPLETE_WARNING =
  "Una parte de la búsqueda tuvo problemas. Estos resultados pueden estar incompletos; reintentá el scout.";

export default function App() {
  const account = useAccount();
  const admin = useAdminRoute();
  const scout = useScoutRunner(account.canUse);
  // Con la cuenta aprobada, APACalc (si está instalada) puede pedir su clave para leer el banco de equipos
  useEffect(() => (account.canUse ? listenForCalcLink() : undefined), [account.canUse]);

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

      {showAdmin && user && <AdminPanel me={user} onPendingChange={account.setPendingCount} />}

      {/* Oculto (no desmontado) mientras se usa el panel: conserva el scout y sus filtros */}
      <div hidden={showAdmin}>
        {scout.screen === "form" && (
          <div className="hero">
            <Logo className="hero-logo" />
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
              <ScoutForm onScout={scout.startLiveTour} />
            ) : (
              <SmogonForm onScout={scout.startSmogon} />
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
            results={scout.results}
            summary={scout.summary}
            refreshing={scout.refreshing}
            mode={scout.mode}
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
