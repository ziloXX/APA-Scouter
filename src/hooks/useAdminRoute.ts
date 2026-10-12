import { useEffect, useState } from "react";

const ADMIN_HASH = "#/admin";

/** El panel de admin vive en #/admin; abrirlo y cerrarlo no recarga la app. */
export function useAdminRoute() {
  const [open, setOpen] = useState(() => location.hash === ADMIN_HASH);

  useEffect(() => {
    const onHash = () => setOpen(location.hash === ADMIN_HASH);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const toggle = (next: boolean) => {
    if (next) {
      location.hash = ADMIN_HASH;
    } else {
      history.replaceState(null, "", location.pathname);
      setOpen(false);
    }
  };

  return { open, toggle };
}
