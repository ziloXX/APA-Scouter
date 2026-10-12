import { useEffect, useMemo, useState } from "react";
import type { AdminAction, PublicAccount } from "../lib/account";
import { StorageCard } from "./StorageCard";

interface Props {
  me: PublicAccount;
  /** Avisa cuántas cuentas quedan pendientes, para el contador del header */
  onPendingChange: (count: number) => void;
}

const SECTIONS: Array<{ status: PublicAccount["status"]; title: string; empty: string }> = [
  { status: "pending", title: "Esperando aprobación", empty: "No hay cuentas pendientes." },
  { status: "approved", title: "Con acceso", empty: "Todavía no hay cuentas aprobadas." },
  { status: "blocked", title: "Sin acceso", empty: "No hay cuentas bloqueadas." },
];

const CONFIRM: Partial<Record<AdminAction, (name: string) => string>> = {
  "make-admin": (name) => `¿Dar admin a ${name}? Va a poder aprobar cuentas y dar o quitar admin a otros.`,
  block: (name) => `¿Quitarle el acceso al Scouter a ${name}? Se le cierra la sesión.`,
};

const date = (ts: number | null) => (ts ? new Date(ts).toLocaleDateString("es-AR") : "—");
const nameOf = (u: PublicAccount) => u.displayName ?? u.username;

export function AdminPanel({ me, onPendingChange }: Props) {
  const [users, setUsers] = useState<PublicAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/users");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo cargar la lista");
      setUsers(data.users);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (users) onPendingChange(users.filter((u) => u.status === "pending").length);
  }, [users, onPendingChange]);

  const byId = useMemo(() => new Map((users ?? []).map((u) => [u.id, u])), [users]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!users || !q) return users ?? [];
    return users.filter((u) => [u.username, u.displayName ?? "", u.id].some((v) => v.toLowerCase().includes(q)));
  }, [users, query]);

  const act = async (user: PublicAccount, action: AdminAction) => {
    const question = CONFIRM[action]?.(nameOf(user));
    if (question && !window.confirm(question)) return;
    setBusy(user.id);
    setError(null);
    try {
      const res = await fetch("/api/admin/users/update", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: user.id, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo guardar el cambio");
      setUsers((prev) => prev?.map((u) => (u.id === user.id ? data.user : u)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="admin-panel">
      <div className="admin-toolbar">
        <div>
          <h2>Panel de admin</h2>
          <p className="hint">Aprobá cuentas nuevas, quitá accesos y elegí quién más administra el Scouter.</p>
        </div>
        <button onClick={() => void load()} disabled={busy !== null}>
          Actualizar
        </button>
      </div>

      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!users && !error && <p className="hint">Cargando cuentas…</p>}

      {users && (
        <>
          {users.length > 8 && (
            <input
              className="admin-search"
              type="search"
              placeholder="Buscar por nombre, usuario o id de Discord"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {SECTIONS.map((section) => {
            const rows = visible.filter((u) => u.status === section.status);
            return (
              <section key={section.status} className="card admin-section">
                <h3>
                  {section.title}
                  <span className="count-badge">{rows.length}</span>
                </h3>
                {rows.length === 0 ? (
                  <p className="hint">{query ? "Ninguna coincide con la búsqueda." : section.empty}</p>
                ) : (
                  <ul className="user-list">
                    {rows.map((user) => (
                      <UserRow
                        key={user.id}
                        user={user}
                        isSelf={user.id === me.id}
                        reviewer={user.reviewedBy ? byId.get(user.reviewedBy) : undefined}
                        busy={busy === user.id}
                        disabled={busy !== null}
                        onAction={(action) => void act(user, action)}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </>
      )}
      <StorageCard />
    </div>
  );
}

interface RowProps {
  user: PublicAccount;
  isSelf: boolean;
  reviewer: PublicAccount | undefined;
  busy: boolean;
  disabled: boolean;
  onAction: (action: AdminAction) => void;
}

function UserRow({ user, isSelf, reviewer, busy, disabled, onAction }: RowProps) {
  // Ni uno mismo ni los admins fijos (ADMIN_DISCORD_IDS) pueden perder permisos desde acá
  const protectedUser = isSelf || user.fixedAdmin;
  const protectedReason = user.fixedAdmin
    ? "Admin fijo: se cambia en ADMIN_DISCORD_IDS"
    : "No podés quitarte permisos a vos mismo";
  const reviewedLabel =
    user.status === "pending"
      ? null
      : `${user.status === "approved" ? "Aprobado" : "Bloqueado"}${reviewer ? ` por ${nameOf(reviewer)}` : ""} el ${date(user.reviewedAt)}`;

  return (
    <li className="user-row">
      <img className="avatar" src={user.avatarUrl} alt="" width={40} height={40} loading="lazy" />
      <div className="user-info">
        <div className="user-name">
          <strong>{nameOf(user)}</strong>
          {user.isAdmin && <span className="source-badge admin-badge">{user.fixedAdmin ? "Admin fijo" : "Admin"}</span>}
          {isSelf && <span className="source-badge">Vos</span>}
        </div>
        <div className="hint">
          @{user.username} · id {user.id}
        </div>
        <div className="hint">
          Registro {date(user.createdAt)} · último ingreso {date(user.lastLoginAt)}
          {reviewedLabel && user.reviewedAt ? ` · ${reviewedLabel}` : ""}
        </div>
      </div>
      <div className="user-actions">
        {busy && <span className="spinner" aria-label="Guardando" />}
        {user.status !== "approved" && (
          <button className="primary" disabled={disabled} onClick={() => onAction("approve")}>
            Aprobar
          </button>
        )}
        {user.status === "approved" && !user.isAdmin && (
          <button disabled={disabled} onClick={() => onAction("make-admin")}>
            Dar admin
          </button>
        )}
        {user.isAdmin && (
          <button
            disabled={disabled || protectedUser}
            title={protectedUser ? protectedReason : undefined}
            onClick={() => onAction("remove-admin")}
          >
            Quitar admin
          </button>
        )}
        {user.status !== "blocked" && (
          <button
            className="danger"
            disabled={disabled || protectedUser}
            title={protectedUser ? protectedReason : undefined}
            onClick={() => onAction("block")}
          >
            {user.status === "pending" ? "Rechazar" : "Quitar acceso"}
          </button>
        )}
      </div>
    </li>
  );
}
