import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import {
  audioBatchFields,
  audioFields,
  audioItem,
  audioParams,
  indexedAudio,
} from "./audio/input.js";
import {
  audioQuoteBatch,
  audioRequest,
  batchAudioRequest,
  quoteAudio,
} from "./audio/quote.js";
import {
  checkQuantityFields,
  imageCount,
  outputCount,
  readOnly,
  reply,
} from "./media-common.js";
import {
  type QuickModel,
  quickModels,
  requestCatalog,
} from "./quick-models.js";
import { quoteQuery, quoteQuick } from "./quick-quote.js";
import {
  indexedRequest,
  params,
  publicMode,
  typeAlias,
  visualFields,
} from "./visual-input.js";

const quickItem = quoteQuery.omit({ media_type: true });
export const batchQuickItem = quickItem
  .extend({
    index: z.int().nonnegative().optional(),
    prompt: z
      .string()
      .optional()
      .describe("Exact prompt to submit for this item."),
    project_id: z.string().min(1).optional(),
  })
  .refine(
    ({ parameters }) =>
      !parameters || !("prompt" in parameters || "input_assets" in parameters),
    "Put prompt and input_assets directly in params.",
  )
  .refine(
    ({ parameters }) =>
      !parameters || !("num_images" in parameters || "count" in parameters),
    "Each batch item must produce one output.",
  );
export function batchFields(
  media: "image" | "video",
  requests: unknown[],
  registry: QuickModel[],
) {
  const indices = new Set<number>();
  return requests.map((raw, position) => {
    const { index, params: settings } = indexedRequest.parse(raw);
    if (indices.has(index)) throw new Error("Each index must be unique.");
    indices.add(index);
    const fields = visualFields(media, settings, registry, "batch");
    return batchQuickItem.parse({
      ...fields,
      ...(index !== position && { index }),
    });
  });
}

const quoteInput = quickItem.partial().extend({
  count: outputCount
    .optional()
    .describe(
      "Identical outputs. Default 1. Images use the model's count (up to 4), videos and recordings support up to 6. Omit with requests. Clone one voice at a time.",
    ),
  prompt: batchQuickItem.shape.prompt,
  project_id: batchQuickItem.shape.project_id,
  generate_audio: z.boolean().optional(),
  negative_prompt: z.string().optional(),
  media_type: z.enum(["image", "video", "audio"]),
  request: audioRequest
    .optional()
    .describe("Legacy audio request. Omit with params."),
  requests: z
    .array(z.union([batchQuickItem, audioItem]))
    .min(1)
    .max(6)
    .optional()
    .describe(
      "Ordered requests for one media type. Include the exact prompt and reference receipts for each Quick item, with quality, generate_audio and other controls directly in params. For audio use speech or voice_change. Omit media_type inside items.",
    ),
});

// Both quote and creation normalize top-level video controls before binding
// the approved inputs. The individual Batch tools already take parameters.
export function videoRequest(input: {
  generate_audio?: boolean;
  negative_prompt?: string;
  parameters?: Record<string, unknown>;
}) {
  const { generate_audio, negative_prompt, parameters, ...rest } = input;
  return batchQuickItem.parse({
    ...rest,
    parameters:
      generate_audio === undefined && negative_prompt === undefined
        ? parameters
        : {
            ...parameters,
            ...(generate_audio !== undefined && { generate_audio }),
            ...(negative_prompt !== undefined && { negative_prompt }),
          },
  });
}

export const quoteWire = z.strictObject({
  media_type: quoteInput.shape.media_type.optional(),
  type: typeAlias,
  params: z.union([params, audioParams]).optional(),
  request: quoteInput.shape.request,
  count: outputCount
    .optional()
    .describe("Legacy audio request only. Prefer params.count."),
  requests: z
    .array(z.union([indexedRequest, indexedAudio, batchAudioRequest]))
    .min(1)
    .max(6)
    .optional(),
});
const quoteFields = quoteInput.omit({ media_type: true });
export function normalizeQuote(
  input: z.infer<typeof quoteWire>,
  media_type: MediaType,
  registry: QuickModel[],
) {
  const { type, media_type: previous, requests, ...fields } = input;

  if (media_type === "audio") {
    if (!requests) return quoteFields.parse(audioFields(fields));
    if (Object.keys(fields).length)
      throw new Error("For a batch supply only media_type and requests.");
    return quoteFields.parse({ requests: audioBatchFields(requests) });
  }
  if (requests) {
    if (Object.keys(fields).length)
      throw new Error("For a batch supply only media_type and requests.");
    return quoteFields.parse({
      requests: batchFields(media_type, requests, registry),
    });
  }
  if (
    !fields.params ||
    fields.count !== undefined ||
    fields.request !== undefined
  )
    throw new Error(
      "Use params for image and video quotes, including params.count.",
    );
  return quoteFields.parse(
    visualFields(media_type, params.parse(fields.params), registry, "quote"),
  );
}

type MediaType = z.infer<typeof quoteInput>["media_type"];
type BatchItem = z.infer<typeof batchQuickItem> | z.infer<typeof audioItem>;
type QuickQuote = Awaited<ReturnType<typeof quoteQuick>>["structuredContent"];
type Quote = QuickQuote | Awaited<ReturnType<typeof quoteAudio>>;

// JSON.stringify visits nested objects recursively. Keep the order of
// requests and reference arrays, even when two items are identical.
function sortFields(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function quoteId(inputs: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(inputs, sortFields))
    .digest("hex");
}

function singleBilling(quote: QuickQuote) {
  return {
    ...quote.billing,
    workspace_id: quote.workspace_id,
    credits: quote.estimated_credits,
  };
}

// Native image count is one task and one price. Bind its effective settings
// so equivalent top-level controls and parameters match on submission.
export async function quoteImage(
  client: SoldyAPIClient,
  input: unknown,
  count: number,
  registry?: QuickModel[],
) {
  const { prompt, project_id, ...settings } = batchQuickItem.parse(input);
  const { structuredContent: quote } = await quoteQuick(
    client,
    {
      media_type: "image",
      ...settings,
      parameters: { ...settings.parameters, num_images: count },
    },
    count > 1 ? { prompt } : undefined,
    registry,
  );
  const { num_images, ...parameters } = quote.parameters;
  const billing = singleBilling(quote);
  return {
    ...quote,
    parameters,
    count,
    billing:
      count === 1
        ? { ...billing, approved_model: quote.model }
        : {
            ...billing,
            count,
            quote_id: quoteId({
              model: quote.model,
              mode: quote.mode,
              prompt,
              project_id,
              input_assets: settings.input_assets,
              parameters,
              count,
              workspace_id: quote.workspace_id,
              billing: quote.billing,
            }),
          },
  };
}

// A quote never reserves an offer. Count each campaign's reported allowance
// once across the batch and never change a free choice into a paid one.
async function quoteItems<T>(
  media_type: MediaType,
  requests: T[],
  quote: (request: T) => Promise<Quote>,
  count: number,
) {
  const items: Array<Quote & { index: number }> = [];
  const campaigns = new Map<string, { used: number; remaining: number }>();
  let estimated_credits = 0;
  // Estimate each configuration once. A count repeats that price and
  // consumes the same number of free uses as separate submissions.
  for (let i = 0; i < requests.length; i += 2) {
    const pair = await Promise.all(
      requests.slice(i, i + 2).map(async (request, offset) => {
        const index = i + offset;
        try {
          return await quote(request);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Quote failed.";
          throw new Error(`requests[${index}]: ${message}`, { cause: error });
        }
      }),
    );
    for (const item of pair) {
      if ("offer" in item) {
        const { campaign, remaining } = item.offer;
        if (campaign && remaining !== undefined) {
          const limit = campaigns.get(campaign) ?? { used: 0, remaining };
          limit.remaining = Math.min(limit.remaining, remaining);
          if (item.free_available) limit.used += count;
          if (limit.used > limit.remaining)
            throw new Error(
              "The batch exceeds the remaining free allowance. Quote fewer requests. No credits were spent.",
            );
          campaigns.set(campaign, limit);
        }
      }
      estimated_credits += item.estimated_credits * count;
      for (let copy = 0; copy < count; copy++)
        items.push({ ...item, index: items.length });
    }
  }
  if (!items[0]) throw new Error("At least one request is required.");
  const { workspace_id, available_credits } = items[0];
  // Approve the work and payment method. The server computes the current cost.
  const choices = items.map(({ billing }) =>
    "quote_id" in billing ? billing.quote_id : billing,
  );
  const quote_id = quoteId([workspace_id, media_type, requests, choices]);
  return {
    billing: { workspace_id, credits: estimated_credits, quote_id },
    ...(count > 1 && { count }),
    media_type,
    workspace_id,
    items,
    estimated_credits,
    available_credits,
    can_afford:
      estimated_credits === 0 || available_credits >= estimated_credits,
    submitted: false,
  };
}

export async function quoteBatch(
  client: SoldyAPIClient,
  media_type: MediaType,
  requests: BatchItem[],
  count = 1,
  catalog?: QuickModel[],
) {
  if (count > 1 && (requests.length !== 1 || media_type === "image"))
    throw new Error("Repeated tasks require one video or audio configuration.");
  if (media_type === "audio") {
    const audio = z.array(audioItem).min(1).max(6).parse(requests);
    const batch = await audioQuoteBatch(client);
    const quote = await quoteItems(
      media_type,
      audio,
      ({ index, ...request }) => quoteAudio(client, request, batch),
      count,
    );
    const { max_running_tasks } = batch.catalog.limits;
    return {
      ...quote,
      max_running_tasks,
      ...(quote.items.length > max_running_tasks && {
        warning:
          "Speech and voice changes share a running task limit. Submission waits briefly for free slots. Check not_submitted items before requesting a new quote.",
      }),
    };
  }
  const quick = z.array(batchQuickItem).min(1).max(6).parse(requests);
  const [workspace, available, registry] = await Promise.all([
    client.getDefaultWorkspaceId(),
    client.availableCredits(),
    catalog ?? quickModels(client, media_type),
  ]);
  return quoteItems(
    media_type,
    quick,
    async ({ index, prompt, project_id, ...settings }) => {
      const result = await quoteQuick(
        client,
        {
          media_type,
          ...settings,
          ...(media_type === "image" && {
            parameters: { ...settings.parameters, num_images: 1 },
          }),
        },
        { prompt, batch: { workspace, available, registry } },
      );
      return result.structuredContent;
    },
    count,
  );
}

export function registerMediaQuote(server: McpServer, client: SoldyAPIClient) {
  server.registerTool(
    "get_quote",
    {
      title: "Estimate image, video or audio credits",
      description:
        "Check pricing, free limits and balance without submitting. For all media use params, including params.count. Each independent request must be {index, params}. Keep the same indices when submitting. For speech use model, prompt and the voice_id and voice_type from get_audio_voices. For voice change or cloning use the recording from upload_audio. For repeated images or videos include the exact prompt and project_id if used. For different settings pass only media_type and 1-6 complete requests. Clone voices individually. Show the estimated total and get approval before submitting the same requests with the top-level billing object.",
      annotations: readOnly,
      inputSchema: quoteWire,
    },
    async (input) => {
      const { media_type, registry } = await requestCatalog(client, input);
      const { requests, count, ...fields } = normalizeQuote(
        input,
        media_type,
        registry,
      );
      if (requests) {
        if (count !== undefined || Object.keys(fields).length)
          throw new Error("For a batch supply only media_type and requests.");
        const quote = await quoteBatch(
          client,
          media_type,
          requests,
          1,
          registry,
        );

        for (const item of quote.items) {
          const request = requests[item.index];
          if (request && "index" in request && request.index !== undefined)
            item.index = request.index;
          if ("mode" in item && "model" in item)
            item.mode = publicMode(item.mode);
        }
        if (media_type !== "image") return reply(quote);
        // num_images is only for the REST estimate and submission.
        const items = quote.items.map((item) => {
          if (!("parameters" in item)) return item;
          const { num_images, ...parameters } = item.parameters;
          return { ...item, parameters };
        });
        return reply({ ...quote, items });
      }
      if (media_type === "audio") {
        const { request } = z
          .strictObject({ request: audioRequest })
          .parse(fields);
        if (count && count > 1)
          return reply(
            await quoteBatch(
              client,
              media_type,
              [batchAudioRequest.parse(request)],
              count,
            ),
          );
        return reply(await quoteAudio(client, request));
      }
      checkQuantityFields(fields.parameters);
      if (media_type === "video") {
        const item = videoRequest(fields);
        if (count && count > 1) {
          const quote = await quoteBatch(
            client,
            media_type,
            [item],
            count,
            registry,
          );
          for (const copy of quote.items) {
            if ("mode" in copy && "model" in copy)
              copy.mode = publicMode(copy.mode);
          }
          return reply(quote);
        }
        const { prompt, project_id, ...settings } = item;
        const { structuredContent: quote } = await quoteQuick(
          client,
          {
            media_type,
            ...settings,
          },
          undefined,
          registry,
        );
        return reply({
          ...quote,
          mode: publicMode(quote.mode),
          billing: { ...singleBilling(quote), approved_model: quote.model },
        });
      }
      const quote = await quoteImage(
        client,
        fields,
        imageCount.parse(count ?? 1),
        registry,
      );
      return reply(quote);
    },
  );
}
