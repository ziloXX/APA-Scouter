import type { ReactNode } from "react";
import type { MeResponse } from "../lib/account";

const RETURN_KEY = "apa-return-hash";

/** Guarda el link abierto (p. ej. un scout compartido) para volver a él después del login. */
export function rememberReturnHash() {
  try {
    if (location.hash) sessionStorage.setItem(RETURN_KEY, location.hash);
  } catch {
    /* storage bloqueado: se vuelve al inicio */
  }
}

export function restoreReturnHash() {
  try {
    const saved = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    if (saved && !location.hash) history.replaceState(null, "", location.pathname + saved);
  } catch {
    /* nada que restaurar */
  }
}

export const LOGIN_NOTICES: Record<string, string> = {
  error: "No se pudo iniciar sesión con Discord. Probá de nuevo.",
  cancelled: "Cancelaste el inicio de sesión en Discord.",
};

interface Props {
  me: MeResponse | null;
  loadFailed: boolean;
  notice: string | null;
  logo: ReactNode;
  onRetry: () => void;
  onLogout: () => void;
}

/** Todo lo que ve alguien que todavía no puede usar el Scouter. */
export function AccessScreen({ me, loadFailed, notice, logo, onRetry, onLogout }: Props) {
  const user = me?.user ?? null;
  const name = user ? (user.displayName ?? user.username) : "";

  let body: ReactNode;
  if (loadFailed) {
    body = (
      <>
        <h2>No se pudo comprobar el acceso</h2>
        <p className="hint">El servidor no respondió. Puede estar despertando: esperá unos segundos.</p>
        <button className="primary" onClick={onRetry}>
          Reintentar
        </button>
      </>
    );
  } else if (!user) {
    body = (
      <>
        <h2>Acceso a APA Scouter</h2>
        <p className="hint">
          Esta herramienta es de la comunidad APA. Entrá con tu cuenta de Discord; la primera vez, un admin tiene que
          aprobar tu cuenta antes de que puedas usarla.
        </p>
        {notice && (
          <div className="error" role="alert">
            {notice}
          </div>
        )}
        {me && !me.loginConfigured && (
          <div className="error" role="alert">
            El login todavía no está configurado en el servidor.
          </div>
        )}
        <button
          className="primary discord-btn"
          disabled={!me?.loginConfigured}
          onClick={() => {
            rememberReturnHash();
            location.href = "/auth/discord";
          }}
        >
          Entrar con Discord
        </button>
      </>
    );
  } else if (user.status === "pending") {
    body = (
      <>
        <AccountBadge avatarUrl={user.avatarUrl} name={name} username={user.username} />
        <h2>Tu cuenta espera aprobación</h2>
        <p className="hint">
          Ya quedó registrada. Avisale a un admin de APA para que la apruebe; cuando lo haga, tocá "Volver a comprobar".
        </p>
        <div className="access-actions">
          <button className="primary" onClick={onRetry}>
            Volver a comprobar
          </button>
          <button onClick={onLogout}>Salir</button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <AccountBadge avatarUrl={user.avatarUrl} name={name} username={user.username} />
        <h2>Sin acceso al Scouter</h2>
        <p className="hint">
          Un admin revocó el acceso de esta cuenta. Si creés que es un error, hablalo con un admin de APA.
        </p>
        <div className="access-actions">
          <button onClick={onLogout}>Salir</button>
        </div>
      </>
    );
  }

  return (
    <div className="app">
      <div className="sun-rays" aria-hidden />
      <div className="hero">
        {logo}
        <div className="scout-form card access-card">{body}</div>
      </div>
    </div>
  );
}

function AccountBadge({ avatarUrl, name, username }: { avatarUrl: string; name: string; username: string }) {
  return (
    <div className="account-badge">
      <img className="avatar" src={avatarUrl} alt="" width={40} height={40} />
      <div>
        <strong>{name}</strong>
        <span className="hint">@{username}</span>
      </div>
    </div>
  );
}
