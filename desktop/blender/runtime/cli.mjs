#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { blender, ffmpeg } from "./binary.mjs";
import manifest from "./package.json" with { type: "json" };
import { offlineGuide } from "./skills.mjs";

const name = "soldy-blender";
export function options(args) {
  const { values: v } = parseArgs({
    args,
    options: {
      edit: { type: "boolean" },
      "allow-python": { type: "boolean" },
      output: { type: "string" },
      project: { type: "string" },
      assets: { type: "string" },
    },
  });
  if (v["allow-python"] && !v.edit)
    throw Error("--allow-python requires --edit");
  return {
    edit: !!v.edit,
    python: !!v["allow-python"],
    output: resolve(v.output || resolve(homedir(), "Soldy", "Blender")),
    project: v.project && resolve(v.project),
    assets: v.assets && resolve(v.assets),
  };
}
async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const v = options(flags);
  const args = [
    fileURLToPath(new URL("./server.mjs", import.meta.url)),
    "--output",
    v.output,
  ];
  if (v.project) args.push("--project", v.project);
  if (v.assets) args.push("--assets", v.assets);
  if (v.edit) args.push("--edit");
  if (v.python) args.push("--allow-python");
  function doctor() {
    if (!blender) throw Error("Install Blender or set BLENDER_EXECUTABLE");
    const summary = execFileSync(
      blender,
      [
        "-b",
        "--factory-startup",
        "--offline-mode",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python-expr",
        "import bpy; print('VERSION '+bpy.app.version_string)",
      ],
      { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] },
    );
    const version = summary.match(/^VERSION (.+)$/m)?.[1];
    if (!version) throw Error("Unable to verify Blender");
    console.log(
      JSON.stringify({
        version: manifest.version,
        blender: version,
        ffmpeg: !!ffmpeg,
        skills: Object.keys(offlineGuide()).length,
        live: "not checked",
      }),
    );
  }
  if (command === "doctor") return doctor();
  if (command === "config")
    return console.log(
      JSON.stringify(
        {
          mcpServers: {
            [name]: {
              command: process.execPath,
              args,
              env: { BLENDER_EXECUTABLE: blender },
            },
          },
        },
        null,
        2,
      ),
    );
  if (command === "install-codex") {
    const codex = (a) =>
      execFileSync("codex", ["mcp", ...a], {
        encoding: "utf8",
        stdio: "pipe",
        timeout: 15000,
      });
    const existing = JSON.parse(codex(["list", "--json"]));
    if (!Array.isArray(existing) || existing.some((x) => x.name === name))
      throw Error("Existing registration or unknown profile. No change.");
    doctor();
    codex([
      "add",
      "--env",
      `BLENDER_EXECUTABLE=${blender}`,
      name,
      "--",
      process.execPath,
      ...args,
    ]);
    console.log(
      "Registered soldy-blender. Refresh the client and verify blender_health.",
    );
    return;
  }
  throw Error(
    "Use doctor, config or install-codex with optional --output DIR --project FILE --assets DIR --edit --allow-python",
  );
}
if (import.meta.main)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
