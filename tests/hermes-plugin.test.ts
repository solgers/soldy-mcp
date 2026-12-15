import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../plugins/hermes/", import.meta.url);
const schema = "https://agent-plugins.org/schemas/1.0.0";
const endpoint = "https://mcp.soldy.ai/mcp";

function read(path: string) {
  return readFileSync(new URL(path, root), "utf8");
}

test("Hermes loads one gated production MCP server with no bundled credentials", () => {
  const files = readdirSync(root, { withFileTypes: true });
  assert.ok(files.every((file) => file.isFile()));
  assert.deepEqual(files.map((file) => file.name).sort(), [
    "README.md",
    "mcp.json",
    "plugin.json",
  ]);
  const plugin = JSON.parse(read("plugin.json"));
  assert.equal(plugin.$schema, `${schema}/plugin.schema.json`);
  assert.equal(plugin.name, "soldy");
  assert.deepEqual(plugin.extensions, {
    "com.nousresearch.hermes": { servers: { soldy: { trust: "untrusted" } } },
  });
  assert.deepEqual(JSON.parse(read("mcp.json")), {
    $schema: `${schema}/mcp.schema.json`,
    mcpServers: { soldy: { type: "streamable-http", url: endpoint } },
  });
});

test("Hermes install, OAuth and catalog instructions match the package", () => {
  const plugin = JSON.parse(read("plugin.json"));
  const guide = read("README.md");
  const catalog = read("../../config-examples/hermes-catalog.md");
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.ok(
    guide.includes(
      "hermes plugins install solgers/soldy-mcp/plugins/hermes --enable",
    ),
  );
  assert.ok(guide.includes("hermes mcp login soldy"));
  assert.ok(guide.includes("open `/mcp` and select `soldy`"));
  assert.ok(catalog.includes(`version: "${plugin.version}"`));
  assert.ok(catalog.includes(`repo: ${plugin.repository}`));
  assert.ok(catalog.includes("subdir: plugins/hermes"));
  assert.ok(catalog.includes(endpoint));
});
