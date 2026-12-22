import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type ApiResponse,
  type SoldyAPIClient,
  SoldyAuthorizationError,
  SoldyHttpError,
} from "../api/client.js";
import { formatApiError, insufficientCreditsResult } from "../api/errors.js";
import { submitAudio } from "./audio/generation.js";
import { audioBatchFields, audioItem, indexedAudio } from "./audio/input.js";
import { audioTask, availableAudioSlots } from "./audio/queries.js";
import { batchAudioRequest } from "./audio/quote.js";
import { confirmedBilling, reply } from "./media-common.js";
import {
  batchFields,
  batchQuickItem,
  quoteBatch,
  videoRequest,
} from "./media-quote.js";
import { billingChoice, quickOperations } from "./quick.js";
import { type QuickModel, quickModels } from "./quick-models.js";

import { indexedRequest } from "./visual-input.js";

const approval = {
  billing: confirmedBilling.describe(
    "Unchanged top-level billing returned by get_quote for these requests.",
  ),
  confirmed: z
    .literal(true)
    .describe("The user approved the entire batch and its estimated credits."),
};
const quickBatch = z.strictObject({
  requests: z.array(batchQuickItem).min(1).max(6),
  ...approval,
});
const visualBatch = quickBatch.extend({
  requests: z.array(indexedRequest).min(1).max(6),
});
const audioBatch = z.strictObject({
  requests: z.array(audioItem).min(1).max(6),
  ...approval,
});
const annotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};
const quickTask = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
});
type Prepared = {
  send: () => Promise<ApiResponse>;
  kind?: z.infer<typeof batchAudioRequest>["kind"];
};

async function sendItem({ send, kind }: Prepared, index: number) {
  const unknown = {
    index,
    status: "unknown",
    error: "Acceptance is uncertain. Check get_tasks before any retry.",
  };
  try {
    const response = await send();
    if (!Number.isInteger(response.code)) return unknown;
    if (response.code !== 0) {
      return {
        index,
        status: "submission_failed",
        error: formatApiError(response),
      };
    }
    const result = kind
      ? audioTask.safeParse(response.data)
      : quickTask.safeParse(response.data);
    if (
      !result.success ||
      (kind && (!("kind" in result.data) || result.data.kind !== kind))
    )
      return unknown;
    return {
      index,
      status: "submitted",
      job_id: result.data.id,
      task_status: result.data.status,
    };
  } catch (error) {
    if (error instanceof SoldyAuthorizationError)
      return {
        index,
        status: "submission_failed",
        authorization_required: true,
        error: error.message,
      };
    if (
      error instanceof SoldyHttpError &&
      error.status < 500 &&
      ![408, 409].includes(error.status)
    )
      return {
        index,
        status: "submission_failed",
        error: `Submission rejected (HTTP ${error.status}).`,
      };
    return unknown;
  }
}

// Complete the price and reference checks for every position before sending
// the first generation. Each position is independent, including repeated inputs.
async function submitBatch(
  connection: SoldyAPIClient,
  media_type: "image" | "video" | "audio",
  {
    requests,
    billing,
  }: z.infer<typeof quickBatch> | z.infer<typeof audioBatch>,
  strictImages: boolean,
  signal: AbortSignal,
  count = 1,
  registry?: QuickModel[],
) {
  const client = await connection.forBatch();
  const quote = await quoteBatch(client, media_type, requests, count, registry);
  if (
    quote.billing.workspace_id !== billing.workspace_id ||
    quote.billing.quote_id !== billing.quote_id
  )
    throw new Error(
      "Batch inputs, workspace or payment method changed. Get a new quote and approval. No tasks submitted.",
    );
  if (!quote.can_afford)
    return insufficientCreditsResult({
      credits: quote.estimated_credits,
      available_credits: quote.available_credits,
    });

  const prepared: Prepared[] = [];
  const quick = quickOperations(client, strictImages);
  for (const item of quote.items) {
    // A repeated video shares the prepared references, but each send creates
    // a new task. Do not combine independent entries with matching inputs.
    if (count > 1 && prepared[0]) {
      prepared.push(prepared[0]);
      continue;
    }
    const request = requests[item.index];
    if (!request) throw new Error("Missing request for batch quote item.");
    if (media_type === "audio" && "kind" in request && "kind" in item) {
      const { index, ...native } = request;
      prepared.push({
        kind: native.kind,
        send: () => submitAudio(client, native, billing.workspace_id),
      });
      continue;
    }
    if (media_type === "audio" || "kind" in request || !("parameters" in item))
      throw new Error("Mismatched batch media type.");
    const send = await quick.prepareSubmission(
      media_type,
      {
        model: item.model,
        mode: item.mode,
        parameters: item.parameters,
        prompt: request.prompt,
        project_id: request.project_id,
        input_assets: request.input_assets,
      },
      billingChoice.unwrap().parse(item.billing),
      media_type === "image" && strictImages ? randomUUID() : undefined,
      { workspace_id: billing.workspace_id },
      registry,
    );
    prepared.push({ send });
  }

  type Receipt = Awaited<ReturnType<typeof sendItem>>;
  const items: Array<
    Receipt | { index: number; status: "not_submitted"; error: string }
  > = [];
  // Check the same org/user counter that admission enforces. Never retry a
  // submitted POST. Bound the wait so the client still gets its job IDs.
  const wait =
    media_type === "audio"
      ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
      : undefined;
  let stopped: string | undefined;
  while (items.length < prepared.length) {
    let parallel = 3;
    if (wait) {
      try {
        wait.throwIfAborted();
        const slots = await availableAudioSlots(
          client,
          billing.workspace_id,
          wait,
        );
        if (!slots) {
          await delay(1_000, undefined, { signal: wait });
          continue;
        }
        parallel = Math.min(parallel, slots);
      } catch (error) {
        stopped =
          error instanceof SoldyAuthorizationError
            ? error.message
            : wait.aborted
              ? "The wait for an audio slot ended."
              : "Could not verify available audio slots.";
        break;
      }
    }
    if (signal.aborted) {
      stopped = "Batch cancelled.";
      break;
    }
    const start = items.length;
    const group = prepared.slice(start, start + parallel);
    const receipts = await Promise.all(
      group.map((job, i) => sendItem(job, start + i)),
    );
    items.push(...receipts);
    if (
      receipts.some(
        (item) =>
          "authorization_required" in item && item.authorization_required,
      )
    ) {
      stopped =
        "Authorization changed. Reconnect before requesting a new quote.";
      break;
    }
  }
  if (stopped) {
    for (let index = items.length; index < prepared.length; index++) {
      items.push({ index, status: "not_submitted", error: stopped });
    }
  }
  // Submission uses array positions. Restore caller IDs even for failures and skipped items.
  if (count === 1)
    for (const item of items) {
      const request = requests[item.index];
      if (request && "index" in request && request.index !== undefined)
        item.index = request.index;
    }
  const jobs = items.flatMap((item) =>
    "job_id" in item && item.job_id
      ? [{ index: item.index, job_id: item.job_id }]
      : [],
  );
  return reply({
    media_type,
    workspace_id: billing.workspace_id,
    ...(count > 1 && { count }),
    items,
    jobs,
    submitted_count: jobs.length,
    failed_count: items.filter((i) => i.status === "submission_failed").length,
    not_submitted_count: items.filter((i) => i.status === "not_submitted")
      .length,
    unknown_count: items.filter((i) => i.status === "unknown").length,
  });
}

export function registerMediaBatches(
  server: McpServer,
  client: SoldyAPIClient,
  strictImages: boolean,
) {
  const instructions =
    "Use 1-6 complete requests in the same order and the top-level billing from get_quote. Submit once after approval of all inputs and the estimate. Each entry can spend credits, including repeated entries. Keep each job ID and check unknown outcomes before retrying. Get fresh approval for not_submitted entries. No card opens on submission. Pass the returned jobs array directly to jobs_wait when nonempty. Once no tasks remain active and at least one is terminal, call show_generation_by_ids once with the original indexed jobs, including failed and unresolved tasks. Combine media types using unique indices, up to 24 per gallery.";
  server.registerTool(
    "create_image_batch",
    {
      title: "Generate a batch of images",
      description: `Generate one image per Quick request. Each entry must be {index, params} with a unique stable index. ${instructions}`,
      inputSchema: visualBatch,
      annotations,
    },
    async (args, { signal }) => {
      const registry = await quickModels(client, "image");
      return submitBatch(
        client,
        "image",
        { ...args, requests: batchFields("image", args.requests, registry) },
        strictImages,
        signal,
        1,
        registry,
      );
    },
  );
  server.registerTool(
    "create_video_batch",
    {
      title: "Generate a batch of videos",
      description: `Generate one video per Quick request. Each entry must be {index, params} with a unique stable index. ${instructions}`,
      inputSchema: visualBatch,
      annotations,
    },
    async (args, { signal }) => {
      const registry = await quickModels(client, "video");
      return submitBatch(
        client,
        "video",
        { ...args, requests: batchFields("video", args.requests, registry) },
        strictImages,
        signal,
        1,
        registry,
      );
    },
  );
  server.registerTool(
    "create_audio_batch",
    {
      title: "Generate a batch of recordings",
      description: `Generate speech or change voices. Use {index, params} with unique indices. Clone voices individually with create_audio. ${instructions}`,
      inputSchema: audioBatch.extend({
        requests: z
          .array(z.union([indexedAudio, batchAudioRequest]))
          .min(1)
          .max(6),
      }),
      annotations,
    },
    (args, { signal }) =>
      submitBatch(
        client,
        "audio",
        { ...args, requests: audioBatchFields(args.requests) },
        strictImages,
        signal,
      ),
  );

  return function submitCopies(
    media: "video" | "audio",
    request: Record<string, unknown>,
    count: number,
    billing: unknown,
    confirmed: boolean | undefined,
    signal: AbortSignal,
    registry?: QuickModel[],
  ) {
    const args =
      media === "audio"
        ? audioBatch.parse({ requests: [request], billing, confirmed })
        : quickBatch.parse({
            requests: [videoRequest(request)],
            billing,
            confirmed,
          });
    return submitBatch(
      client,
      media,
      args,
      strictImages,
      signal,
      count,
      registry,
    );
  };
}

export type SubmitCopies = ReturnType<typeof registerMediaBatches>;
