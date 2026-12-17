import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../server/server.js";

async function connect(t: TestContext) {
  const { server } = createServer("https://api.invalid", async () => "test");
  const client = new Client({ name: "wait-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await Promise.all([client.connect(a), server.connect(b)]);
  return client;
}

test(
  "a deadline preserves completed reads and cancels a stalled sibling",
  { timeout: 5000 },
  async (t) => {
    const client = await connect(t);
    const requests: string[] = [];
    let aborted = false;
    t.mock.method(
      globalThis,
      "fetch",
      async (input: string, init: RequestInit) => {
        const id = new URL(input).pathname.split("/").pop();
        assert.ok(id);
        requests.push(id);
        if (id === "slow") {
          const signal = init.signal;
          assert.ok(signal);
          return new Promise<Response>((_, reject) =>
            signal.addEventListener("abort", () => {
              aborted = true;
              reject(signal.reason);
            }),
          );
        }
        if (id === "missing")
          return new Response("private reason", { status: 404 });
        if (id === "expired")
          return new Response("private credentials", { status: 401 });
        return Response.json({
          code: 0,
          data: {
            id,
            status: "succeeded",
            results: {
              image_url:
                "https://storage.googleapis.com/bucket/a/b/c/generation-watermarked/asset.jpg",
            },
          },
        });
      },
    );
    const reply = await client.callTool({
      name: "jobs_wait",
      arguments: {
        media_type: "image",
        task_ids: ["ready", "missing", "slow", "next"],
        timeout_seconds: 1,
      },
    });
    assert.equal(aborted, true);
    assert.deepEqual(requests, ["ready", "missing", "slow"]);
    assert.deepEqual(reply.structuredContent, {
      media_type: "image",
      items: [
        { index: 0, task_id: "ready", status: "succeeded" },
        { index: 1, task_id: "missing", status: "unavailable" },
        { index: 2, task_id: "slow", status: "timeout" },
        { index: 3, task_id: "next", status: "timeout" },
      ],
      all_terminal: false,
      poll_after_seconds: 3,
    });
    assert.doesNotMatch(JSON.stringify(reply), /https:|private reason/);

    // Expired credentials terminate the whole call even with a stalled sibling.
    aborted = false;
    const expired = await client.callTool({
      name: "jobs_wait",
      arguments: { media_type: "video", task_ids: ["slow", "expired"] },
    });
    assert.equal(aborted, true);
    assert.equal(expired.isError, true);
    assert.match(JSON.stringify(expired.content), /401/);
    assert.doesNotMatch(JSON.stringify(expired), /private credentials/);
  },
);

test(
  "MCP cancellation aborts workspace discovery before reading audio",
  { timeout: 5000 },
  async (t) => {
    const client = await connect(t);
    const controller = new AbortController();
    const calls: string[] = [];
    const aborted = new Promise<void>((resolve) => {
      t.mock.method(
        globalThis,
        "fetch",
        async (input: string, init: RequestInit) => {
          calls.push(new URL(input).pathname);
          const signal = init.signal;
          assert.ok(signal);
          controller.abort();
          return new Promise<Response>((_, reject) =>
            signal.addEventListener("abort", () => {
              resolve();
              reject(signal.reason);
            }),
          );
        },
      );
    });
    await assert.rejects(
      client.callTool(
        {
          name: "jobs_wait",
          arguments: { media_type: "audio", task_ids: ["audiotask_test"] },
        },
        undefined,
        { signal: controller.signal },
      ),
    );
    await aborted;
    assert.deepEqual(calls, ["/api/v1/public/workspace/list"]);
  },
);

test("unresolved IDs stop polling and retain their gallery positions", async (t) => {
  const client = await connect(t);
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const id = new URL(input).pathname.split("/").pop();
    if (id === "missing") return new Response("", { status: 404 });
    return Response.json({
      code: 0,
      data: { id, status: id === "failed" ? "failed" : "unrecognized" },
    });
  });
  const selection = {
    media_type: "image",
    task_ids: ["missing", "failed", "unrecognized"],
  };
  const items = [
    { index: 0, task_id: "missing", status: "unavailable" },
    { index: 1, task_id: "failed", status: "failed" },
    { index: 2, task_id: "unrecognized", status: "unknown" },
  ];
  const wait = await client.callTool({
    name: "jobs_wait",
    arguments: selection,
  });
  assert.deepEqual(wait.structuredContent, {
    media_type: "image",
    items,
    all_terminal: false,
  });
  const gallery = await client.callTool({
    name: "show_batch_results",
    arguments: selection,
  });
  assert.deepEqual(gallery.structuredContent?.items, items);
});
