import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// Todas las llamadas al propio servidor llevan la clave de acceso de la
// comunidad (si el server no la exige, el header extra es inocuo)
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("/")) {
    init.headers = {
      ...(init.headers ?? {}),
      "x-apa-key": localStorage.getItem("apa-key") ?? "",
    };
  }
  return originalFetch(input, init);
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
