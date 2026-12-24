// Old client configurations track @latest. Prefer the separately installed
// binary, and keep unmigrated workstations on their last compatible release.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function launch(
  command: "recast-connect" | "recast-internal-mcp",
  args: string[],
) {
  const entry = join(homedir(), ".soldy", "soldy-recast-admin.mjs");
  if (
    command === "recast-connect" &&
    (args.length !== 2 ||
      !["codex", "claude"].includes(args[0]) ||
      !/^https?:\/\//i.test(args[1]))
  ) {
    throw new Error("Expected a supported client and an API origin.");
  }
  const installed = lstatSync(entry, { throwIfNoEntry: false });
  if (installed) {
    if (!installed.isFile()) throw new Error("Invalid private connector file.");
    process.argv = [process.execPath, entry, command, ...args];
    await import(pathToFileURL(entry).href);
    return;
  }
  // Do not resolve a project-local CLI or read project npm settings.
  if (process.env.SOLDY_LEGACY_LAUNCH)
    throw new Error("Install the private connector before retrying.");
  const cwd = mkdtempSync(join(tmpdir(), "soldy-compat-"));
  try {
    const result = spawnSync(
      "npx",
      [
        "--yes",
        "--ignore-scripts",
        `--userconfig=${join(cwd, "empty.npmrc")}`,
        "--registry=https://registry.npmjs.org",
        "@soldy_ai/cli@0.1.0",
        command,
        ...args,
      ],
      {
        cwd,
        env: { ...process.env, SOLDY_LEGACY_LAUNCH: "1" },
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
