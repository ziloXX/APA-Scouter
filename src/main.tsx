import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { createAuthFetch } from "./lib/authFetch";

// Todas las llamadas al propio servidor llevan la clave de acceso de la
// comunidad (si el server no la exige, el header extra es inocuo)
window.fetch = createAuthFetch(window.fetch.bind(window), location.origin, () => localStorage.getItem("apa-key") ?? "");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
