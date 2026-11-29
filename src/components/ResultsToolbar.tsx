import { useState } from "react";
import { dbApi } from "../lib/apiClient";
import { copyText } from "../lib/clipboard";
import { IS_DEMO_MODE } from "../lib/demoMode";
import { toId } from "../lib/normalize";
import type { Mode, Summary } from "../hooks/useScoutRunner";
import type { ScoutedTeam } from "../types";
import { CopyIcon, ShareIcon } from "./icons";

interface Props {
  mode: Mode;
  label: string;
  summary: Summary;
  results: ScoutedTeam[];
  /** Replays visibles para "Copiar replays"; sin lista no se muestra el botón */
  replayUrls?: string[];
  demoPresetId?: string;
}

type ShareState = "idle" | "saving" | "copied" | "error";

const SHARE_LABELS: Record<Exclude<ShareState, "idle">, string> = {
  copied: "¡Link copiado!",
  saving: "Guardando…",
  error: "Error al compartir",
};

/** Conteo de resultados + copiar replays + compartir el scout (link estable por jugador y tier en Smogon). */
export function ResultsToolbar({ mode, label, summary, results, replayUrls, demoPresetId }: Props) {
  const [copied, setCopied] = useState(false);
  const [share, setShare] = useState<ShareState>("idle");

  const flash = (state: ShareState) => {
    setShare(state);
    setTimeout(() => setShare("idle"), 2500);
  };

  const shareScout = async () => {
    if (share === "saving") return;
    setShare("saving");
    try {
      if (IS_DEMO_MODE) {
        await copyText(`${location.origin}${location.pathname}#/demo/${demoPresetId ?? "gen9ou"}`);
        flash("copied");
        return;
      }
      const value = (name: string) => summary.find((row) => row.label === name)?.value;
      const { token } = await dbApi<{ token: string }>("/shared", {
        kind: mode,
        summary,
        results,
        ...(mode === "smogon"
          ? { smogonId: toId(value("Rival (Smogon)") ?? ""), format: value("Tier"), preserveExisting: true }
          : {}),
      });
      await copyText(`${location.origin}${location.pathname}#/scout/${token}`);
      flash("copied");
    } catch {
      flash("error");
    }
  };

  const copyReplays = async () => {
    await copyText(replayUrls!.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="results-toolbar">
      <span className="hint">{label}</span>
      <div className="toolbar-actions">
        {replayUrls && (
          <button className={"copy-btn" + (copied ? " copied" : "")} onClick={copyReplays}>
            {copied ? (
              "¡Copiadas!"
            ) : (
              <>
                <CopyIcon /> Copiar replays
              </>
            )}
          </button>
        )}
        <button
          className={"copy-btn" + (share === "copied" ? " copied" : "")}
          onClick={shareScout}
          disabled={share === "saving"}
          title="Genera un link para que otros vean este scout"
        >
          {share === "idle" ? (
            <>
              <ShareIcon /> Compartir Scout
            </>
          ) : (
            SHARE_LABELS[share]
          )}
        </button>
      </div>
    </div>
  );
}
