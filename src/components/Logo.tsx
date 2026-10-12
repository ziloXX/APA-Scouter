import { useState } from "react";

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
      src="/logo.png"
      alt="Escudo de la comunidad APA"
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}
