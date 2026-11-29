import { useState } from "react";
import { IS_DEMO_MODE } from "../lib/demoMode";

/** Escudo de APA; si la imagen no carga, el nombre en texto. */
export function Logo({ className }: { className?: string }) {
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
      src={IS_DEMO_MODE ? "./logo.png" : "/logo.png"}
      alt="Escudo de la comunidad APA"
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}
