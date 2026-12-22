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
        if (id === "imgtask_slow") {
          const signal = init.signal;
          assert.ok(signal);
          return new Promise<Response>((_, reject) =>
            signal.addEventListener("abort", () => {
              aborted = true;
              reject(signal.reason);
            }),
          );
        }
        if (id === "imgtask_missing")
          return new Response("private reason", { status: 404 });
        if (id === "imgtask_expired")
          return new Response("private credentials", { status: 401 });
        return Response.json({
          code: 0,
          data: { id, status: "succeeded" },
        });
      },
    );
    const jobs = ["ready", "missing", "slow", "next"].map((id, i) => ({
      index: i * 2,
      job_id: `imgtask_${id}`,
    }));
    const reply = await client.callTool({
      name: "jobs_wait",
      arguments: { jobs, timeout_seconds: 1 },
    });
    assert.equal(aborted, true);
    assert.deepEqual(
      requests,
      jobs.slice(0, 3).map((job) => job.job_id),
    );
    assert.deepEqual(reply.structuredContent, {
      jobs: [
        { ...jobs[0], type: "image", status: "completed" },
        {
          ...jobs[1],
          status: "lookup_failed",
          retryable: false,
          error: "Task unavailable. Check the ID and workspace.",
        },
        { ...jobs[2], type: "image", status: "waiting" },
        { ...jobs[3], type: "image", status: "waiting" },
      ],
      summary: { total: 4, active: 2, errors: 1, failed: 0, completed: 1 },
      timed_out: true,
      all_terminal: false,
      poll_after_seconds: 3,
    });
    assert.doesNotMatch(JSON.stringify(reply), /https:|private reason/);

    // Expired credentials terminate the whole call even with a stalled sibling.
    aborted = false;
    const expired = await client.callTool({
      name: "jobs_wait",
      arguments: { jobs: [jobs[2], { index: 7, job_id: "imgtask_expired" }] },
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
          arguments: { jobs: [{ index: 0, job_id: "audiotask_test" }] },
        },
        undefined,
        { signal: controller.signal },
      ),
    );
    await aborted;
    assert.deepEqual(calls, ["/api/v1/public/workspace/list"]);
  },
);

test("temporary lookup errors retry without repeating terminal reads", async (t) => {
  const client = await connect(t);
  let attempts = 0;
  let missing = 0;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const id = new URL(input).pathname.split("/").pop();
    if (id === "imgtask_missing") {
      missing++;
      return new Response("private", { status: 404 });
    }
    if (++attempts <= 2) return new Response("private", { status: 503 });
    return Response.json({ code: 0, data: { id, status: "succeeded" } });
  });
  const job = { index: 8, job_id: "imgtask_retry" };
  const snapshot = await client.callTool({
    name: "jobs_wait",
    arguments: { jobs: [job], timeout_seconds: 0 },
  });
  assert.deepEqual(snapshot.structuredContent, {
    jobs: [
      {
        ...job,
        status: "lookup_failed",
        retryable: true,
        error: "Task lookup temporarily unavailable.",
      },
    ],
    summary: { total: 1, completed: 0, active: 1, failed: 0, errors: 0 },
    timed_out: true,
    all_terminal: false,
    poll_after_seconds: 3,
  });
  const other = { index: 1, job_id: "imgtask_missing" };
  const wait = await client.callTool({
    name: "jobs_wait",
    arguments: { jobs: [job, other] },
  });
  assert.deepEqual(wait.structuredContent, {
    jobs: [
      { ...job, type: "image", status: "completed" },
      {
        ...other,
        status: "lookup_failed",
        retryable: false,
        error: "Task unavailable. Check the ID and workspace.",
      },
    ],
    all_terminal: true,
    summary: { total: 2, completed: 1, active: 0, failed: 0, errors: 1 },
  });
  assert.ok(!("poll_after_seconds" in wait.structuredContent));
  assert.doesNotMatch(JSON.stringify(wait), /private/);
  assert.equal(attempts, 3);
  assert.equal(missing, 1);
});

test("unresolved IDs retain their gallery positions", async (t) => {
  const client = await connect(t);
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const id = new URL(input).pathname.split("/").pop();
    if (id === "imgtask_missing") return new Response("", { status: 404 });
    if (id === "imgtask_busy") return new Response("", { status: 503 });
    return Response.json({
      code: 0,
      data: { id, status: id === "imgtask_failed" ? "failed" : "unrecognized" },
    });
  });
  const jobs = ["missing", "failed", "unrecognized", "busy"].map(
    (id, index) => ({
      index: index * 3,
      job_id: `imgtask_${id}`,
    }),
  );
  const gallery = await client.callTool({
    name: "show_generation_by_ids",
    arguments: { jobs: [...jobs].reverse() },
  });
  assert.partialDeepStrictEqual(gallery.structuredContent, {
    all_found: false,
    jobs: jobs.map((job, i) => ({
      ...job,
      status: i === 1 ? "failed" : "lookup_failed",
      ...(i !== 1 && { retryable: i === 3 }),
    })),
    items: [{ id: jobs[1].job_id, status: "failed" }],
  });
});
