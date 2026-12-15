import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../server/server.js";

function read(file: string) {
  const url = new URL(
    `../config-examples/paperclip/${file}.json`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(url, "utf8"));
}

test("Paperclip requests one personal workspace grant with refresh", () => {
  const app = read("soldy");
  const review = read("permission-review");
  const endpoint = "https://mcp.soldy.ai/mcp";
  assert.equal(app.slug, "soldy");
  assert.deepEqual(app.urlPatterns, [endpoint]);
  assert.equal(app.methods.length, 1);
  const [method] = app.methods;
  assert.equal(method.transport, "mcp_remote");
  assert.equal(method.auth, "oauth");
  assert.deepEqual(method.grantKinds, ["user"]);
  assert.deepEqual(method.ownershipModes, ["dcr"]);
  assert.deepEqual(method.defaults, {
    serverUrl: endpoint,
    scopesHint: ["soldy:workspace", "offline_access"],
  });
  assert.equal(review.app, app.slug);
  assert.equal(review.method, method.key);
  assert.equal(review.auth, method.auth);
  assert.equal(review.policy, "explicit");
  assert.deepEqual(review.requestedScopes, method.defaults.scopesHint);
});

test("Paperclip reviews every workspace-bound tool at its declared risk", async (t) => {
  const { server } = createServer(
    "https://api.invalid",
    async () => assert.fail("Discovery must not need a token"),
    undefined,
    undefined,
    { bearer: true, authorizedWorkspace: { id: "wsp_test", name: "Test" } },
  );
  const client = new Client({ name: "catalog-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await Promise.all([client.connect(a), server.connect(b)]);
  const { tools } = await client.listTools();
  const review = read("soldy").reviewedTools;
  assert.equal(review.quarantineNewEntries, true);
  assert.equal(review.unlisted, "write");
  const groups: Record<string, string[]> = {
    read: [],
    write: [],
    destructive: [],
  };
  for (const tool of tools) {
    const hints = tool.annotations;
    const level = hints?.destructiveHint
      ? "destructive"
      : hints?.readOnlyHint
        ? "read"
        : "write";
    groups[level].push(tool.name);
  }
  for (const [level, names] of Object.entries(groups)) {
    assert.deepEqual(
      review[level],
      names.sort(),
      `Review changed ${level} tools`,
    );
  }
});
