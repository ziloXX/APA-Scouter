import type { PublicAccount } from "../lib/account";
import { Logo } from "./Logo";

interface Props {
  user: PublicAccount | null;
  isAdmin: boolean;
  adminOpen: boolean;
  /** Cuentas esperando aprobación (solo admins) */
  pending: number;
  onToggleAdmin: (open: boolean) => void;
  onLogout: () => void;
}

export function AppHeader({ user, isAdmin, adminOpen, pending, onToggleAdmin, onLogout }: Props) {
  return (
    <header className="app-header">
      <Logo className="header-logo" />
      <div className="header-text">
        <span className="header-title">Scouter</span>
        <span className="subtitle">Scouting de replays · Comunidad APA</span>
      </div>
      {user && (
        <div className="header-account">
          {isAdmin && (
            <button onClick={() => onToggleAdmin(!adminOpen)}>
              {adminOpen ? "Volver al Scouter" : "Panel de admin"}
              {!adminOpen && pending > 0 && (
                <span className="count-badge" title={`${pending} cuenta(s) esperando aprobación`}>
                  {pending}
                </span>
              )}
            </button>
          )}
          <img className="avatar" src={user.avatarUrl} alt="" width={32} height={32} />
          <span className="header-user" title={`@${user.username}`}>
            {user.displayName ?? user.username}
          </span>
          <button onClick={onLogout}>Salir</button>
        </div>
      )}
      <div className="flag-ribbon" aria-hidden />
    </header>
  );
}
