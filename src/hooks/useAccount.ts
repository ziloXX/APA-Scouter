import { useCallback, useEffect, useState } from "react";
import { LOGIN_NOTICES, restoreReturnHash } from "../components/AccessScreen";
import { ACCESS_LOST_EVENT } from "../lib/authFetch";
import type { MeResponse } from "../lib/account";

/** Cuenta actual: sin sesión, pendiente o bloqueada, la app muestra AccessScreen. */
export function useAccount() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoadFailed(false);
    try {
      const res = await fetch("/api/me");
      if (!res.ok) throw new Error(String(res.status));
      const data: MeResponse = await res.json();
      if (data.user?.status === "approved") restoreReturnHash();
      setMe(data);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    // Volviendo de Discord: ?login=error|cancelled
    const login = new URLSearchParams(location.search).get("login");
    if (login) {
      setLoginNotice(LOGIN_NOTICES[login] ?? LOGIN_NOTICES.error);
      history.replaceState(null, "", location.pathname + location.hash);
    }
    void reload();
    // La API rechazó la sesión a mitad de uso (vencida, cuenta bloqueada)
    const onLost = () => void reload();
    window.addEventListener(ACCESS_LOST_EVENT, onLost);
    return () => window.removeEventListener(ACCESS_LOST_EVENT, onLost);
  }, [reload]);

  const logout = useCallback(async () => {
    await fetch("/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(
      () => {},
    );
    location.href = "/";
  }, []);

  /** El panel de admin informa cuántas cuentas siguen pendientes (contador del header). */
  const setPendingCount = useCallback((count: number) => {
    setMe((prev) => (prev && prev.pendingCount !== count ? { ...prev, pendingCount: count } : prev));
  }, []);

  return {
    me,
    loading: !me && !loadFailed,
    loadFailed,
    loginNotice,
    canUse: Boolean(me && (me.authDisabled || me.user?.status === "approved")),
    isAdmin: Boolean(me?.user?.isAdmin && me.user.status === "approved"),
    reload,
    logout,
    setPendingCount,
  };
}
