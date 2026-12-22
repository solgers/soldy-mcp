import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  apiSecret,
  createFixture,
  subjectToken,
} from "./fixtures/stateless-api.mjs";
import {
  fixtureState,
  mcpRequest,
  readRecast,
  verifyGenerationReplay,
  verifyWorkflow,
} from "./fixtures/stateless-client.mjs";

async function bind(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return;
    await pause(50);
  }
  assert.fail("Timed out waiting for the pilot condition");
}

async function startMcp(t, fixture, stateless = true) {
  const reserve = createServer();
  const port = await bind(reserve);
  await new Promise((resolve) => reserve.close(resolve));
  const child = spawn(process.execPath, ["dist/http.js"], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      HOST: "127.0.0.1",
      SOLDY_MCP_URL: `http://127.0.0.1:${port}/mcp`,
      SOLDY_API_URL: fixture,
      SOLDY_WEB_URL: "http://127.0.0.1",
      SOLDY_MCP_API_SECRET: apiSecret,
      SOLDY_MCP_STATELESS_HTTP: String(stateless),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "exit");
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
    });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await closed;
  });
  await waitFor(() => {
    assert.equal(child.exitCode, null, output);
    return output.includes("Soldy OAuth MCP listening");
  });
  return { base: `http://127.0.0.1:${port}`, child, closed };
}

test(
  "stateless MCP serves two instances and drains an in-flight tool response",
  { timeout: 20_000 },
  async (t) => {
    const mock = createFixture();
    const fixture = `http://127.0.0.1:${await bind(mock)}`;
    t.after(() => {
      mock.close();
      mock.closeAllConnections();
    });
    const first = await startMcp(t, fixture);
    const second = await startMcp(t, fixture);
    await verifyWorkflow(first.base, second.base, fixture);

    const bases = [first.base, second.base];
    const observed = new Set();
    let next = 0;
    const client = new Client({ name: "official-sdk-pilot", version: "1" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`${first.base}/mcp`),
      {
        requestInit: { headers: { Authorization: `Bearer ${subjectToken}` } },
        fetch: (input, init) => {
          const origin = bases[next++ % bases.length];
          observed.add(origin);
          return fetch(new URL(new URL(input).pathname, origin), init);
        },
      },
    );
    await client.connect(transport);
    assert(
      (await client.listTools()).tools.some(
        (tool) => tool.name === "upload_complete",
      ),
    );
    await client.close();
    assert.equal(observed.size, 2);

    const draining = readRecast(first.base, 10, "task_pilot_held");
    await waitFor(async () => (await fixtureState(fixture)).waiting === 1);
    assert(first.child.kill("SIGTERM"));
    const newTask = await readRecast(second.base, 11, "task_pilot");
    assert.equal(newTask.structuredContent.status, "succeeded");
    assert.equal(
      first.child.exitCode,
      null,
      "old instance must still be processing the held request",
    );
    await fetch(`${fixture}/fixture/release`, { method: "POST" });
    assert.equal((await draining).structuredContent.job_id, "task_pilot_held");
    assert.equal((await first.closed)[0], 0);
  },
);

test(
  "a rolling replacement refreshes connected tools across stateless replicas",
  { timeout: 20_000 },
  async (t) => {
    const mock = createFixture();
    const fixture = `http://127.0.0.1:${await bind(mock)}`;
    t.after(() => {
      mock.close();
      mock.closeAllConnections();
    });
    const first = await startMcp(t, fixture);
    const second = await startMcp(t, fixture);
    let current = first.base;
    const headers = { Authorization: `Bearer ${subjectToken}` };
    const updates = [];
    const clients = [];
    for (const name of ["codex-mcp-client", "claude-code"]) {
      let subscribed = false;
      const transport = new StreamableHTTPClientTransport(
        new URL(`${current}/mcp`),
        {
          requestInit: { headers },
          fetch: async (url, init) => {
            const response = await fetch(
              new URL(new URL(url).pathname, current),
              init,
            );
            if (init.method === "GET") subscribed = response.ok;
            return response;
          },
        },
      );
      const client = new Client(
        { name, version: "1" },
        {
          listChanged: {
            tools: {
              autoRefresh: true,
              debounceMs: 0,
              onChanged: (error, tools) => updates.push({ name, error, tools }),
            },
          },
        },
      );
      t.after(() => client.close());
      await client.connect(transport);
      await waitFor(() => subscribed);
      assert.equal(client.getServerCapabilities().tools.listChanged, true);
      assert.equal(Boolean(transport.sessionId), name === "codex-mcp-client");
      await client.listTools();
      clients.push(transport);
    }
    assert.equal(updates.length, 0);
    const id = clients[0].sessionId;
    const tampered = await mcpRequest(
      second.base,
      { id: 21, method: "tools/list" },
      {
        "Mcp-Session-Id": id.slice(0, -1) + (id.endsWith("a") ? "b" : "a"),
      },
    );
    assert.equal(tampered.status, 404);
    await tampered.text();
    const stream = await fetch(`${second.base}/mcp`, {
      headers: { Accept: "text/event-stream", "Mcp-Session-Id": id },
    });
    assert.equal(stream.status, 401);
    await stream.text();
    current = second.base;
    assert(first.child.kill("SIGUSR2"));
    await waitFor(() => updates.length >= 2);
    assert.deepEqual(updates.map((u) => u.name).sort(), [
      "claude-code",
      "codex-mcp-client",
    ]);
    for (const update of updates) {
      assert.ifError(update.error);
      assert(update.tools.some((tool) => tool.name === "load_skill"));
    }
    const retired = await fetch(`${first.base}/mcp`, {
      headers: { ...headers, Accept: "text/event-stream" },
    });
    assert.equal(retired.status, 503);
    await retired.text();
    assert.equal((await fixtureState(fixture)).imageRequests, 0);
    first.child.kill("SIGTERM");
    assert.equal((await first.closed)[0], 0);
  },
);

test("the default stateful client may still submit an image without a request ID", async (t) => {
  const mock = createFixture();
  const fixture = `http://127.0.0.1:${await bind(mock)}`;
  t.after(() => {
    mock.close();
    mock.closeAllConnections();
  });
  const mcp = await startMcp(t, fixture, false);
  const client = new Client({ name: "legacy-pilot", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${mcp.base}/api/v1/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${subjectToken}` } },
    }),
  );
  try {
    const accepted = await client.callTool({
      name: "create_image",
      arguments: {
        billing: {
          workspace_id: "ws_pilot",
          credits: 1,
          approved_model: "gpt-image-2",
          use_credits: true,
        },
        params: {
          model: "gpt-image-2",
          mode: "text_to_image",
          prompt: "legacy fixture only",
        },
      },
    });
    assert(!accepted.isError);
    assert.equal((await fixtureState(fixture)).imageCharges, 1);
  } finally {
    await client.close();
  }
});

test(
  "Quick image retries after a lost response keep one task, one charge and the saved reference",
  { timeout: 20_000 },
  async (t) => {
    const mock = createFixture();
    const fixture = `http://127.0.0.1:${await bind(mock)}`;
    t.after(() => {
      mock.close();
      mock.closeAllConnections();
    });
    const first = await startMcp(t, fixture);
    const second = await startMcp(t, fixture);
    await verifyWorkflow(first.base, second.base, fixture);
    const outcome = await verifyGenerationReplay(
      first.base,
      second.base,
      fixture,
    );
    assert.equal(outcome.originalAndRetryTaskId, "image_pilot_1");
    assert.equal(outcome.chargesForOriginalAndRetry, 1);
    assert.equal(outcome.deliberateNewTaskId, "image_pilot_2");
  },
);
