import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

test("Gemini CLI ships only the hosted Soldy extension manifest", () => {
  const dir = new URL("../config-examples/gemini/", import.meta.url);
  assert.deepEqual(readdirSync(dir), ["gemini-extension.json"]);
  const manifest = JSON.parse(
    readFileSync(new URL("gemini-extension.json", dir), "utf8"),
  );
  assert.equal(manifest.name, "soldy");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.description.trim());
  assert.deepEqual(manifest.mcpServers, {
    soldy: { httpUrl: "https://mcp.soldy.ai/mcp" },
  });
});
