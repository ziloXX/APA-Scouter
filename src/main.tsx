import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { ACCESS_LOST_EVENT, createAuthFetch } from "./lib/authFetch";
import { installErrorReporting } from "./lib/errorReporting";

// La sesión va en una cookie; si el server la rechaza a mitad de uso (vencida,
// cuenta bloqueada) la app vuelve a comprobar el acceso
window.fetch = createAuthFetch(window.fetch.bind(window), location.origin, () =>
  window.dispatchEvent(new Event(ACCESS_LOST_EVENT)),
);

installErrorReporting();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
