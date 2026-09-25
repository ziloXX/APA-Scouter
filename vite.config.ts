import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { replayProxy, parseAccounts } from "./server/replayProxy";
import { createSmogonApi } from "./server/api";
import { createDbApi } from "./server/dbApi";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const smogonApi = createSmogonApi(parseAccounts(env));
  const dbApi = createDbApi();

  return {
    plugins: [
      react(),
      {
        name: "apa-scouter-server",
        configureServer(server) {
          server.middlewares.use("/api/access", (_req, res) => {
            res.setHeader("content-type", "application/json");
            res.end('{"ok":true}');
          });
          server.middlewares.use("/showdown-replays", replayProxy);
          server.middlewares.use("/api/smogon", smogonApi);
          server.middlewares.use("/api/db", dbApi);
        },
        configurePreviewServer(server) {
          server.middlewares.use("/api/access", (_req, res) => {
            res.setHeader("content-type", "application/json");
            res.end('{"ok":true}');
          });
          server.middlewares.use("/showdown-replays", replayProxy);
          server.middlewares.use("/api/smogon", smogonApi);
          server.middlewares.use("/api/db", dbApi);
        },
      },
    ],
  };
});
