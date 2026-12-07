import { defineConfig, loadEnv, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import { replayProxy, parseAccounts } from "./server/replayProxy";
import { createSmogonApi } from "./server/api";
import { createDbApi, lazyDb } from "./server/dbApi";
import { createBankApi } from "./server/bankApi";
import { createSuperbank } from "./server/superbank";
import { createAuth, readAuthConfig } from "./server/auth";
import { createClientErrorApi } from "./server/clientErrors";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const isDemo = mode === "demo" || env.VITE_DEMO_MODE === "true";

  const mountApi = (middlewares: Connect.Server) => {
    const getDb = lazyDb();
    const authGate = createAuth(readAuthConfig(env), getDb);
    const smogonApi = createSmogonApi(parseAccounts(env));
    const bankApi = createBankApi(getDb);
    const superbank = createSuperbank(getDb);
    const dbApi = createDbApi(
      getDb,
      (format) => {
        bankApi.invalidate(format);
        superbank.invalidate(format);
      },
      superbank,
    );

    // El mismo login y control de acceso que el server de producción
    const auth: Connect.NextHandleFunction = (req, res, next) => {
      authGate(req, res).then((handled) => {
        if (!handled) next();
      }, next);
    };

    middlewares.use(auth);
    middlewares.use("/showdown-replays", replayProxy);
    middlewares.use("/api/smogon", smogonApi);
    middlewares.use("/api/db", dbApi);
    middlewares.use("/api/bank", bankApi.handler);
    middlewares.use("/api/client-error", createClientErrorApi());
  };

  return {
    base: isDemo ? "./" : "/",
    define: {
      __IS_DEMO_MODE__: JSON.stringify(isDemo),
    },
    plugins: [
      react(),
      {
        name: "apa-scouter-server",
        configureServer(server) {
          if (!isDemo) mountApi(server.middlewares);
        },
        configurePreviewServer(server) {
          if (!isDemo) mountApi(server.middlewares);
        },
      },
    ],
  };
});
