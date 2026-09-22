import { build } from "esbuild";
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const files = readdirSync("tests").filter((name) => name.endsWith(".test.ts"));
await build({ entryPoints: ["server/main.ts"], outfile: ".test-build/app.cjs", bundle: true, platform: "node", format: "cjs", external: ["@libsql/client"] });
await build({
  entryPoints: files.map((name) => `tests/${name}`),
  outdir: ".test-build", outExtension: { ".js": ".cjs" },
  bundle: true, platform: "node", format: "cjs", external: ["@libsql/client"],
});
const result = spawnSync(process.execPath, ["--test", ...files.map((name) => `.test-build/${name.replace(/\.ts$/, ".cjs")}`)], {
  stdio: "inherit",
  env: { ...process.env, TURSO_DATABASE_URL: "file::memory:", TURSO_AUTH_TOKEN: "", SMOGON_ACCOUNTS: "", SMOGON_USER: "", SMOGON_PASS: "", SMOGON_RELAY_URL: "", SMOGON_RELAY_KEY: "" },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
