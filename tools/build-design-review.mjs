import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const astro = fileURLToPath(
  new URL("../apps/web/node_modules/astro/bin/astro.mjs", import.meta.url),
);
const cwd = fileURLToPath(new URL("../apps/web/", import.meta.url));
const result = spawnSync(
  process.execPath,
  [astro, "build", "--outDir", "dist-review"],
  {
    cwd,
    env: { ...process.env, DESIGN_SYSTEM_REVIEW: "1" },
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
