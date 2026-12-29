#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connectAE } from "./adapter.mjs";
import manifest from "./package.json" with { type: "json" };
import { offlineGuide } from "./skills.mjs";

const name = "soldy-after-effects";
const entry = fileURLToPath(new URL("./server.mjs", import.meta.url));
const runtime = fileURLToPath(new URL(".", import.meta.url));
const [command, flag, ...extra] = process.argv.slice(2);
const usage =
  "soldy-after-effects doctor | config [--edit] | install-codex [--edit]";
const args = flag === "--edit" ? [entry, "--edit"] : [entry];
function codex(argv) {
  try {
    return execFileSync("codex", ["mcp", ...argv], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15000,
    });
  } catch {
    throw Error(
      "Codex MCP command failed. Check the Codex CLI and configuration before retrying.",
    );
  }
}
async function doctor() {
  const guide = await offlineGuide();
  const ae = await connectAE(runtime, process.execPath);
  try {
    const catalog = (await ae.call("ae_catalog")).structuredContent;
    if (!ae.tools.some((t) => t.name === "ae_project_info"))
      throw Error("Project inspection is disabled in this profile");
    console.log(
      JSON.stringify({
        version: manifest.version,
        contract: catalog.contract,
        kumo: catalog.upstreamVersion,
        skills: guide.index.length,
        sharedSkills: guide.guides.length,
        sharedReferences: guide.guides.flatMap((g) => g.references).length,
        references: guide.index.flatMap((s) => s.files).length,
        liveProject: "not checked",
      }),
    );
  } finally {
    await ae.close();
  }
}
async function main() {
  if (
    extra.length ||
    (flag !== undefined && (flag !== "--edit" || command === "doctor"))
  )
    throw Error(usage);
  if (command === "doctor") return doctor();
  if (command === "config") {
    console.log(
      JSON.stringify(
        { mcpServers: { [name]: { command: process.execPath, args } } },
        null,
        2,
      ),
    );
    return;
  }
  if (command === "install-codex") {
    const servers = JSON.parse(codex(["list", "--json"]));
    if (!Array.isArray(servers) || servers.some((s) => s.name === name))
      throw Error(
        "Cannot safely add soldy-after-effects. Check existing connections. No changes made.",
      );
    await doctor();
    codex(["add", name, "--", process.execPath, ...args]);
    console.log(
      "Registered soldy-after-effects. Refresh Codex and call ae_project_info to verify the live project.",
    );
    return;
  }
  throw Error(usage);
}
try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
