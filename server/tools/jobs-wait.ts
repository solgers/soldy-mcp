import { setTimeout as delay } from "node:timers/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SoldyAPIClient, SoldyAuthorizationError } from "../api/client.js";
import { mediaUrl, quickResultUrls } from "../ui/results.js";
import { audioTaskId } from "./audio/queries.js";
import { jobMediaType, readOnly, reply } from "./media-common.js";
import { retryableLookup, taskId, taskLookup } from "./media-queries.js";
import { resolveQuickTask } from "./quick.js";
import { audioDetails } from "./quick-result.js";

const maxWait = 15;
const pollSeconds = 3;
const job = z.strictObject({
  index: z
    .int()
    .nonnegative()
    .describe(
      "Stable position from the original request. Keep it when polling a subset.",
    ),
  job_id: taskId
    .refine((id) => {
      return /^(img|vid)task_.+$/.test(id) || audioTaskId.safeParse(id).success;
    }, "Use an accepted Soldy image, video or audio job ID.")
    .describe("Accepted Soldy job ID (imgtask_, vidtask_ or audiotask_)."),
});
export function indexedJobs(limit: number) {
  return z
    .array(job)
    .min(1)
    .max(limit)
    .refine(
      (jobs) => new Set(jobs.map((j) => j.job_id)).size === jobs.length,
      "Pass each submitted job ID only once.",
    )
    .refine(
      (jobs) => new Set(jobs.map((j) => j.index)).size === jobs.length,
      "Use a unique index for each job.",
    );
}
const query = z.strictObject({
  jobs: indexedJobs(8),
  timeout_seconds: z
    .int()
    .min(0)
    .max(maxWait)
    .default(maxWait)
    .describe("Seconds to wait. Use 0 for one immediate snapshot."),
});
export const jobResult = job.extend({
  type: z.enum(["image", "video", "audio", "3d"]).optional(),
  status: z.enum([
    "pending",
    "waiting",
    "queued",
    "dna",
    "script",
    "visuals",
    "vision",
    "flow",
    "in_progress",
    "ip_detect",
    "completed",
    "canceled",
    "failed",
    "nsfw",
    "ip_detected",
    "lookup_failed",
  ]),
  model: z.string().optional(),
  result_url: z.string().optional(),
  thumbnail_url: z.string().optional(),
  error: z.string().optional(),
  retryable: z.boolean().optional(),
  file_name: z.string().optional(),
  short_id: z.string().optional(),
  exr_url: z.string().optional(),
  cashback: z.string().optional(),
});
type Result = z.infer<typeof jobResult>;
const output = z.strictObject({
  jobs: z.array(jobResult),
  all_terminal: z.boolean(),
  summary: z.strictObject({
    total: z.int(),
    active: z.int(),
    completed: z.int(),
    failed: z.int(),
    errors: z.int(),
  }),
  poll_after_seconds: z.number().optional(),
  timed_out: z.boolean().optional(),
  aborted: z.boolean().optional(),
});

export function jobStatus(raw: unknown): Result["status"] {
  switch (raw) {
    case "succeeded":
      return "completed";
    case "cancelled":
      return "canceled";
    case "running":
    case "processing":
    case "generating":
      return "in_progress";
    case "submitted":
      return "pending";
    default:
      return jobResult.shape.status.safeParse(raw).data ?? "lookup_failed";
  }
}

function bucket(item: Result) {
  switch (item.status) {
    case "completed":
      return "completed";
    case "failed":
    case "canceled":
    case "nsfw":
    case "ip_detected":
      return "failed";
    case "lookup_failed":
      return item.retryable ? "active" : "errors";
    default:
      return "active";
  }
}

type Slot = { job: z.infer<typeof job>; current: Result };

function lookupFailed(item: Slot["job"], retryable: boolean): Result {
  return {
    ...item,
    status: "lookup_failed",
    retryable,
    error: retryable
      ? "Task lookup temporarily unavailable."
      : "Task unavailable. Check the ID and workspace.",
  };
}

async function waitForJobs(
  connection: SoldyAPIClient,
  { jobs, timeout_seconds }: z.infer<typeof query>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  // Keep result positions independent of the caller's sparse indices.
  const slots: Slot[] = jobs.map((job) => ({
    job,
    current: { ...job, type: jobMediaType(job.job_id), status: "waiting" },
  }));
  const stop = new AbortController();
  const scope = AbortSignal.any([signal, stop.signal]);
  async function poll() {
    const client = await connection.forBatch(scope);
    let pending = slots;
    const lookups = new Map<string, ReturnType<typeof taskLookup>>();
    async function check(slot: Slot) {
      const { job } = slot;
      const id = job.job_id;
      const type = jobMediaType(id);
      if (!type) {
        slot.current = lookupFailed(job, false);
        return;
      }
      const lookup = lookups.get(type) ?? taskLookup(client, type, "status");
      lookups.set(type, lookup);
      try {
        const read = await lookup;
        const task = await read(id);
        scope.throwIfAborted();
        const current: Result = {
          ...job,
          type,
          status: jobStatus(task.status),
        };
        if (current.status === "lookup_failed") {
          slot.current = lookupFailed(job, false);
          return;
        }
        if (typeof task.model === "string") current.model = task.model;
        if (bucket(current) === "failed")
          current.error = `Generation ${current.status}.`;
        slot.current = current;
        if (task.status !== "succeeded") return;
        if (type === "audio") {
          const url = "kind" in task && audioDetails(task).url;
          if (url) current.result_url = url;
        } else if (!("kind" in task)) {
          const display = await resolveQuickTask(client, type, id, task);
          scope.throwIfAborted();
          const [url] = quickResultUrls(type, display);
          const thumbnail =
            mediaUrl(display.results?.thumbnail_url) ??
            mediaUrl(display.results?.poster_url);
          if (url) current.result_url = url;
          if (thumbnail) current.thumbnail_url = thumbnail;
        }
      } catch (error) {
        scope.throwIfAborted();
        if (error instanceof SoldyAuthorizationError) throw error;
        // Display failures cannot undo completion or expose the stored source.
        if (slot.current.status === "completed") return;
        slot.current = lookupFailed(job, retryableLookup(error));
      }
    }
    do {
      // Retry workspace discovery if its previous lookup failed transiently.
      lookups.clear();
      for (let start = 0; start < pending.length; start += 3) {
        scope.throwIfAborted();
        await Promise.all(pending.slice(start, start + 3).map(check));
      }
      pending = pending.filter((slot) => bucket(slot.current) === "active");
      if (!timeout_seconds || !pending.length) return;
      await delay(pollSeconds * 1000, undefined, { signal: scope });
    } while (!scope.aborted);
  }
  try {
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

  const states = slots.map((slot) => slot.current);
  const summary = {
    total: jobs.length,
    active: 0,
    completed: 0,
    failed: 0,
    errors: 0,
  };
  for (const item of states) summary[bucket(item)]++;
  return reply({
    jobs: states,
    summary,
    all_terminal: summary.active === 0,
    ...(summary.active > 0 && {
      poll_after_seconds: pollSeconds,
      timed_out: true,
    }),
  });
}

export function registerJobsWait(server: McpServer, client: SoldyAPIClient) {
  server.registerTool(
    "jobs_wait",
    {
      title: "Wait for generation jobs",
      description:
        "Wait for 1-8 image, video or audio jobs together without opening a card. Pass the jobs array from generation. When combining batches, keep indices unique and stable. When all_terminal is false, wait poll_after_seconds and recheck only active or retryable lookup_failed jobs. Never resubmit. Reuse single and count cards. For independent batches, after all groups settle, pass all accepted {index, job_id} pairs to show_generation_by_ids in one gallery (up to 24 per call).",
      inputSchema: query,
      outputSchema: output,
      annotations: readOnly,
    },
    (args, { signal }) => waitForJobs(client, args, signal),
  );
}
