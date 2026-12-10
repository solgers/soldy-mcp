import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);

function json(path: string) {
  return JSON.parse(readFileSync(new URL(path, root), "utf8"));
}

const dir = "./plugins/soldy";
const config = {
  mcpServers: {
    soldy: { type: "http", url: "https://mcp.soldy.ai/mcp" },
  },
};

test("Cursor resolves the production Soldy MCP server", () => {
  const marketplace = json(".cursor-plugin/marketplace.json");
  const entry = marketplace.plugins.find(
    (plugin: { name: string }) => plugin.name === "soldy",
  );
  assert.equal(entry?.source, dir);
  const manifest = json(`${dir}/.cursor-plugin/plugin.json`);
  assert.equal(manifest.name, entry.name);
  assert.equal(manifest.mcpServers, "./mcp.json");
  assert.deepEqual(json(`${dir}/${manifest.mcpServers}`), config);
  assert.equal(manifest.logo, "assets/logo.png");
});

test("Codex declares soldy@soldy with install-time auth and the production server", () => {
  const marketplace = json(".agents/plugins/marketplace.json");
  assert.equal(marketplace.name, "soldy");
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.name, "soldy");
  assert.equal(entry.category, "Creativity");
  assert.deepEqual(entry.source, { source: "local", path: dir });
  assert.deepEqual(entry.policy, {
    installation: "AVAILABLE",
    authentication: "ON_INSTALL",
  });
  const manifest = json(`${dir}/.codex-plugin/plugin.json`);
  assert.equal(manifest.name, entry.name);
  assert.equal(
    manifest.version,
    json(`${dir}/.cursor-plugin/plugin.json`).version,
  );
  assert.equal(manifest.interface.logo, "./assets/logo.png");
  assert.equal(manifest.interface.composerIcon, manifest.interface.logo);
  assert.equal(manifest.mcpServers, "./mcp.json");
  assert.deepEqual(json(`${dir}/${manifest.mcpServers}`), config);
});

test("the shared plugin directory only contains public distribution files", () => {
  const logo = readFileSync(new URL(`${dir}/assets/logo.png`, root));
  assert.equal(logo.readUInt32BE(0), 0x89504e47);
  assert.equal(logo.readUInt32BE(16), logo.readUInt32BE(20));
  // Keep the published plugin independent of the service and admin tooling.
  const directory = fileURLToPath(new URL(dir, root));
  const files = readdirSync(directory, { recursive: true, encoding: "utf8" });
  for (const path of files) {
    assert.ok(!lstatSync(join(directory, path)).isSymbolicLink(), path);
  }
  assert.deepEqual(files.map((path) => path.split(sep).join("/")).sort(), [
    ".claude-plugin",
    ".claude-plugin/plugin.json",
    ".codex-plugin",
    ".codex-plugin/plugin.json",
    ".cursor-plugin",
    ".cursor-plugin/plugin.json",
    "README.md",
    "assets",
    "assets/logo.png",
    "mcp.json",
  ]);
});

test("Claude Code loads the shared hosted plugin", () => {
  const marketplace = json(".claude-plugin/marketplace.json");
  assert.equal(marketplace.name, "soldy");
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.source, dir);
  const manifest = json(`${dir}/.claude-plugin/plugin.json`);
  assert.equal(manifest.name, "soldy");
  assert.equal(manifest.name, entry.name);
  assert.equal(
    manifest.version,
    json(`${dir}/.codex-plugin/plugin.json`).version,
  );
  assert.equal(manifest.mcpServers, "./mcp.json");
  assert.deepEqual(json(`${dir}/${manifest.mcpServers}`), config);
});

test("Gemini, Kimi and the registry use only the production endpoint", () => {
  const { url } = config.mcpServers.soldy;
  const gemini = json("config-examples/gemini/gemini-extension.json");
  assert.deepEqual(gemini.mcpServers, { soldy: { httpUrl: url } });
  assert.deepEqual(json("config-examples/kimi/mcp.json"), {
    mcpServers: { soldy: { url } },
  });
  const entry = json("server.json");
  assert.equal(entry.name, "io.github.solgers/soldy");
  assert.deepEqual(entry.remotes, [{ type: "streamable-http", url }]);
  assert.equal(entry.packages, undefined);
});
