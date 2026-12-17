import { setTimeout as delay } from "node:timers/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SoldyAPIClient, SoldyAuthorizationError } from "../api/client.js";
import { audioTaskId } from "./audio/queries.js";
import { mediaTaskStatus, readOnly, reply } from "./media-common.js";
import { mediaType, taskId, taskLookup, visitTasks } from "./media-queries.js";

const maxWait = 15;
const pollSeconds = 3;
const terminal = new Set(["succeeded", "failed", "cancelled", "canceled"]);
const query = z.strictObject({
  media_type: mediaType,
  task_ids: z
    .array(taskId)
    .min(1)
    .max(8)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Pass distinct submitted task IDs in request order.",
    ),
  timeout_seconds: z
    .int()
    .min(0)
    .max(maxWait)
    .default(maxWait)
    .describe(
      "Seconds to wait for completion. Use 0 for one immediate snapshot.",
    ),
});

type Status = z.infer<typeof mediaTaskStatus> | "unavailable" | "timeout";

function active(status: Status) {
  return (
    !terminal.has(status) && status !== "unknown" && status !== "unavailable"
  );
}

async function waitForJobs(
  connection: SoldyAPIClient,
  { media_type, task_ids, timeout_seconds }: z.infer<typeof query>,
  signal: AbortSignal,
) {
  if (media_type === "audio") z.array(audioTaskId).parse(task_ids);
  signal.throwIfAborted();
  const states = new Map<string, Status>();
  const stop = new AbortController();
  const scope = AbortSignal.any([signal, stop.signal]);

  async function poll() {
    const client = await connection.forBatch(scope);
    const lookup = await taskLookup(client, media_type, "status");
    let pending = task_ids;
    do {
      await visitTasks(pending, lookup, (item) => {
        scope.throwIfAborted();
        states.set(
          item.task_id,
          "task" in item
            ? mediaTaskStatus.parse(item.task.status)
            : "unavailable",
        );
      });
      pending = pending.filter((id) => active(states.get(id) ?? "timeout"));
      if (!timeout_seconds || !pending.length) return;
      await delay(pollSeconds * 1000, undefined, { signal: scope });
    } while (!scope.aborted);
  }

  try {
    // Bound credential resolution and stalled I/O even for a single snapshot.
    // The deadline stops reads only and never cancels a generation.
    await Promise.race([
      poll(),
      delay((timeout_seconds || maxWait) * 1000, undefined, { signal: scope }),
    ]);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SoldyAuthorizationError) throw error;
    throw new Error(
      "Could not check tasks. Verify the connection and workspace.",
    );
  } finally {
    stop.abort();
  }

  const items = task_ids.map((task_id, index) => ({
    index,
    task_id,
    status: states.get(task_id) ?? "timeout",
  }));
  return reply({
    media_type,
    items,
    all_terminal: items.every((item) => terminal.has(item.status)),
    ...(items.some((item) => active(item.status)) && {
      poll_after_seconds: pollSeconds,
    }),
  });
}

export function registerJobsWait(server: McpServer, client: SoldyAPIClient) {
  server.registerTool(
    "jobs_wait",
    {
      title: "Wait for generation jobs",
      description:
        "Wait for 1-8 submitted image, video or audio tasks of one type without opening a card. When poll_after_seconds is present, wait that long and recheck only active IDs, including timeouts. Report unknown or unavailable IDs separately and never resubmit. Reuse the card for singles and count. For independent batches, once no IDs remain active across groups and at least one is terminal, call show_batch_results once with all accepted IDs in request order, including failed and unresolved tasks.",
      inputSchema: query,
      annotations: readOnly,
    },
    (args, { signal }) => waitForJobs(client, args, signal),
  );
}
