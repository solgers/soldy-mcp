import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const require = createRequire(import.meta.url);

// Do not ship obsolete modules left behind by a source move.
rmSync(new URL("dist/", root), { recursive: true, force: true });
for (const project of ["tsconfig.json", "tsconfig.recast-cli.json"]) {
  execFileSync(
    process.execPath,
    [require.resolve("typescript/bin/tsc"), "-p", project],
    {
      cwd: fileURLToPath(root),
      stdio: "inherit",
    },
  );
}
await import("./sync-legacy-views.mjs");
