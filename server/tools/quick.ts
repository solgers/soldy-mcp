import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SoldyAPIClient, SoldyHttpError } from "../api/client.js";
import { formatApiError, insufficientCreditsResult } from "../api/errors.js";
import { appAndModel, creationResultTemplate } from "../ui/resources.js";
import {
  generationResult,
  registerGenerationResult,
  resultTemplate,
} from "../ui/results.js";
import {
  type DisplayMetadata,
  resolveGenerationDisplay,
} from "./generation-display.js";
import type { SubmitCopies } from "./media-batch.js";
import {
  checkQuantityFields,
  confirmedBilling,
  imageCount,
  jobReceipt,
  outputCount,
  quotedPrice,
} from "./media-common.js";
import { quoteImage, videoRequest } from "./media-quote.js";
import { videoResolution } from "./quick-filter.js";
import {
  persistQuickReference,
  prepareQuickReferences,
} from "./quick-materials.js";
import { type QuickModel, quickModels } from "./quick-models.js";
import { quoteQuery, resolveQuickSettings } from "./quick-quote.js";
import { audioResult, quickDetails, quickReferences } from "./quick-result.js";
import {
  localParams,
  params,
  publicMode,
  visualFields,
} from "./visual-input.js";

type ApprovedItem = { workspace_id: string };

const offer = z.strictObject({ offer_campaign: z.string().trim().min(1) });
const paid = z.strictObject({ use_credits: z.literal(true) });

export const billingChoice = z
  .union([offer, paid])
  .optional()
  .describe(
    "Pass the billing object from the approved quote. Never replace an expired free offer with credits without fresh approval.",
  );

const singlePrice = {
  ...quotedPrice.shape,
  approved_model: z.string().min(1),
};
const singleBilling = z.union([
  offer.extend(singlePrice),
  paid.extend(singlePrice),
]);
const quantityApproval = {
  ...confirmedBilling.shape,
  count: imageCount.min(2),
};
const imageBilling = z.union([
  singleBilling,
  offer.extend(quantityApproval),
  paid.extend(quantityApproval),
]);

// Match the canonical model even if its old ID has since become an alias.
// Multi-output submissions validate the model through their quote_id.
function quickApproval(billing: z.infer<typeof imageBilling>, model: string) {
  if ("approved_model" in billing && billing.approved_model !== model)
    throw new Error("The model changed. Get a new quote and approval.");
  const choice: z.infer<typeof billingChoice> =
    "offer_campaign" in billing
      ? { offer_campaign: billing.offer_campaign }
      : { use_credits: true };
  return { choice, approved: { workspace_id: billing.workspace_id } };
}

type TextBlock = { type: "text"; text: string };

export interface GenerationTask extends DisplayMetadata {
  id?: string;
  project_id?: string;
  lineage_id?: string;
  status?: string;
  provider?: string;
  model?: string;
  mode?: string;
  prompt?: string;
  resolution?: string;
  ratio?: string;
  duration?: number;
  generate_audio?: boolean;
  negative_prompt?: string;
  image_size?: string;
  quality?: string;
  num_images?: number;
  output_format?: string;
  error?: string;
  failure_reason?: string;
  request?: Record<string, unknown>;
  input_assets?: Record<string, unknown>;
  results?: Record<string, unknown>;
  source_results?: Record<string, unknown>;
  charged_cost?: number;
  credit_reserved?: boolean;
  credit_committed?: boolean;
  credit_cost?: number | null;
  retry_number?: number;
  created_at?: string;
}

function textBlock(text: string): TextBlock {
  return { type: "text", text };
}

function textResult(text: string): { content: TextBlock[] } {
  return { content: [textBlock(text)] };
}

function errorResult(text: string): { content: TextBlock[]; isError: true } {
  return { content: [textBlock(text)], isError: true };
}

// An earlier POST may have spent the remaining credits or free allowance.
// A fresh quote cannot prove whether that request was accepted.
function uncertainImage(request_id: string, reason: string) {
  return {
    ...errorResult(
      `${reason} The status of image request ${request_id} is unknown. Check get_tasks with media_type=image in the approved workspace first. Never change billing or use a new ID for recovery. Retry only with the same request_id and identical approved inputs.`,
    ),
    structuredContent: { request_id, status: "unknown" },
  };
}

function jsonBlock(value: unknown): string {
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

function scalar(value: unknown): string {
  if (value === undefined || value === null || value === "") return "-";
  return String(value);
}

function hasMedia(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasMedia);
  const url = isRecord(value) ? value.url : value;
  return typeof url === "string" && url.trim() !== "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Keep workspace receipts intact until Quick has recorded the selected assets.
function validateMaskedImage(args: ImageGenerateArgs) {
  const assets = args.input_assets;
  if (!assets || assets.image_mask_url === undefined) return;
  const { image_urls: images, image_mask_url: mask } = assets;
  if (
    args.mode !== "image_to_image" ||
    !Array.isArray(images) ||
    !hasMedia(images[0])
  )
    throw new Error(
      "A mask requires image_to_image with the base image first in image_urls.",
    );
  if (Array.isArray(mask) || !hasMedia(mask))
    throw new Error("Supply one PNG mask in image_mask_url.");
  const geometry = ["ratio", "image_size", "resolution", "aspect_ratio"];
  if (
    args.ratio !== undefined ||
    args.image_size !== undefined ||
    geometry.some((key) => args.parameters?.[key] !== undefined)
  )
    throw new Error(
      "Omit ratio, image_size, resolution and aspect_ratio for a masked edit.",
    );
}

function formatTask(kind: "video" | "image", task: GenerationTask): string {
  const lines = [
    `${kind === "video" ? "Video" : "Image"} task: \`${scalar(task.id)}\``,
    `Status: ${scalar(task.status)}`,
    `Project: \`${scalar(task.project_id)}\``,
    `Lineage: \`${scalar(task.lineage_id)}\``,
    `Model: ${scalar(task.model)} (${scalar(task.provider)})`,
    `Mode: ${scalar(task.mode && publicMode(task.mode))}`,
  ];

  if (task.prompt) lines.push(`Prompt: ${task.prompt}`);
  if (task.ratio) lines.push(`Ratio: ${task.ratio}`);
  if (task.resolution) lines.push(`Resolution: ${task.resolution}`);
  if (task.duration) lines.push(`Duration: ${task.duration}s`);
  if (task.image_size) lines.push(`Image size: ${task.image_size}`);
  if (task.quality) lines.push(`Quality: ${task.quality}`);
  if (task.num_images) lines.push(`Images: ${task.num_images}`);
  if (task.output_format) lines.push(`Output format: ${task.output_format}`);
  if (task.charged_cost != null)
    lines.push(`Credits charged: ${task.charged_cost}`);
  if (task.credit_cost != null) lines.push(`Credit cost: ${task.credit_cost}`);
  if (task.error) lines.push(`Error: ${task.error}`);
  if (task.failure_reason) lines.push(`Failure reason: ${task.failure_reason}`);
  if (task.results) {
    lines.push("Results:");
    lines.push(jsonBlock(task.results));
  }

  return lines.join("\n");
}

function buildVideoGenerateBody(args: {
  project_id?: string;
  model: string;
  mode: string;
  prompt?: string;
  duration?: number;
  ratio?: string;
  resolution?: string | number;
  generate_audio?: boolean;
  negative_prompt?: string;
  parameters?: Record<string, unknown>;
  input_assets?: Record<string, unknown>;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: args.model,
    mode: args.mode,
  };
  if (args.project_id) body.project_id = args.project_id;
  if (args.prompt) body.prompt = args.prompt;
  if (args.duration !== undefined) body.duration = args.duration;
  if (args.ratio) body.ratio = args.ratio;
  if (args.resolution) body.resolution = args.resolution;
  if (args.generate_audio !== undefined)
    body.generate_audio = args.generate_audio;
  if (args.negative_prompt !== undefined)
    body.negative_prompt = args.negative_prompt;
  if (args.parameters) body.parameters = args.parameters;
  if (args.input_assets) body.input_assets = args.input_assets;
  return body;
}

interface ImageGenerateArgs {
  project_id?: string;
  model: string;
  mode: string;
  prompt?: string;
  image_size?: string;
  quality?: string;
  ratio?: string;
  output_format?: string;
  count?: number;
  parameters?: Record<string, unknown>;
  input_assets?: Record<string, unknown>;
}

function buildImageGenerateBody(
  args: ImageGenerateArgs,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: args.model,
    mode: args.mode,
  };
  if (args.project_id) body.project_id = args.project_id;
  if (args.prompt) body.prompt = args.prompt;
  if (args.image_size) body.image_size = args.image_size;
  if (args.quality) body.quality = args.quality;
  if (args.ratio) body.ratio = args.ratio;
  if (args.output_format) body.output_format = args.output_format;
  if (args.count !== undefined) body.num_images = args.count;
  if (args.parameters) body.parameters = args.parameters;
  if (args.input_assets) body.input_assets = args.input_assets;
  return body;
}

// Project create_image's top-level controls into the same registry settings
// used by get_quote. Top-level fields win over their parameter equivalents.
function imageRequest(args: ImageGenerateArgs) {
  const { count, image_size, quality, output_format, ...request } = args;
  return {
    ...request,
    parameters: {
      ...request.parameters,
      ...(image_size && { image_size }),
      ...(quality && { quality }),
      ...(output_format && { output_format }),
    },
  };
}

export async function readQuickAttempts(
  client: SoldyAPIClient,
  media_type: "image" | "video",
  task_id: string,
) {
  const response = await client.get<GenerationTask[]>(
    `/public/project/${media_type}/lineage/${encodeURIComponent(task_id)}`,
    client.authorizedWorkspaceId
      ? { workspace_id: client.authorizedWorkspaceId }
      : undefined,
  );
  if (response.code !== 0) throw new Error(formatApiError(response));
  if (!Array.isArray(response.data))
    throw new Error("Could not read the task retry history.");
  if (
    client.authorizedWorkspaceId &&
    !response.data.some((task) => task.id === task_id)
  )
    throw new Error("Task not found in the authorized workspace.");
  return response.data;
}

export async function resolveQuickTask(
  client: SoldyAPIClient,
  media: "image" | "video",
  taskId: string,
  task: GenerationTask,
): Promise<GenerationTask> {
  if (task.id && task.id !== taskId)
    throw new Error("Unexpected Quick task ID.");
  if (task.status !== "succeeded" || !task.results) return task;
  const display = await resolveGenerationDisplay(
    client,
    taskId,
    media,
    task.results,
  );
  return display.media_variant
    ? { ...task, ...display, source_results: task.results }
    : task;
}

// Share workspace binding, billing and task lookup with the CLI.
export function quickOperations(
  client: SoldyAPIClient,
  requireImageRequestId = false,
) {
  async function withQuickContext(
    media: "image" | "video",
    body: Record<string, unknown>,
    billing: z.infer<typeof billingChoice>,
    approved?: ApprovedItem,
    catalog?: QuickModel[],
  ) {
    const needsSlots =
      media === "video" &&
      (body.mode === "video_edit" || body.mode === "video_extend");
    const controls = isRecord(body.parameters) ? body.parameters : {};
    if (
      media === "video" &&
      controls.draft === true &&
      body.resolution === undefined &&
      controls.resolution === undefined
    )
      body.resolution = "480p";
    const needsResolution =
      media === "video" &&
      (body.resolution !== undefined || controls.resolution !== undefined);
    const requiredSlots = new Set<string>();
    if ((needsSlots || needsResolution) && typeof body.mode === "string") {
      // Older drafts may still refer to a concrete provider ID.
      const registry = catalog ?? (await quickModels(client, "video"));
      let model = registry.find((entry) => entry.id === body.model);
      if (!model) {
        const legacy = await client.get<typeof registry>(
          "/public/video/models",
        );
        if (legacy.code !== 0) throw new Error(formatApiError(legacy));
        model = legacy.data?.find((entry) => entry.id === body.model);
      }
      if (!model)
        throw new Error("The selected Quick video model is unavailable.");
      const condition =
        needsSlots ||
        (isRecord(body.input_assets) &&
          Object.values(body.input_assets).some(hasMedia))
          ? "has_reference_media"
          : "no_reference_media";
      const profile = model.input_profiles?.find(
        (p) => p.mode === body.mode && (!p.when || p.when === condition),
      );
      const params = model.input_profiles?.length
        ? (profile?.params ?? [])
        : (model.params ?? []);
      if (needsResolution) {
        const { resolution: previous, ...rest } = controls;
        const value = videoResolution(params, body.mode, {
          ...controls,
          ...body,
        });
        if (
          controls.draft === true &&
          (body.model !== "seedance-2.5" || value !== "480p")
        )
          throw new Error("Draft requires Seedance 2.5 at 480p.");
        // The API's top-level resolution is string-only and overrides parameters.
        if (typeof value === "number") {
          delete body.resolution;
          body.parameters = { ...rest, resolution: value };
        } else {
          body.resolution = value;
          if (previous !== undefined) {
            if (Object.keys(rest).length) body.parameters = rest;
            else delete body.parameters;
          }
        }
      }
      for (const param of params) {
        if (
          needsSlots &&
          param?.type === "file" &&
          (param.required || (param.min_count ?? 0) > 0) &&
          (!param.modes?.length || param.modes.includes(body.mode))
        )
          requiredSlots.add(param.key);
      }
    }
    // The API creates a Quick History project only when it receives context,
    // including for plain stdio requests without billing or saved references.
    const workspaceId = await client.getDefaultWorkspaceId();
    if (approved && workspaceId !== approved.workspace_id)
      throw new Error(
        "The selected workspace changed. Get a new quote and approval.",
      );
    let quickProjectId: string | undefined;
    if (typeof body.project_id === "string") {
      // A caller may continue a gallery already visible in this workspace.
      const history = await client.get<
        { project_id: string; quick_generation_project_id?: string }[]
      >(`/public/project/${media}/tasks`, {
        workspace_id: workspaceId,
        project_id: body.project_id,
        page_size: "1",
      });
      const match =
        history.code === 0 && Array.isArray(history.data)
          ? history.data.find((task) => task.project_id === body.project_id)
          : undefined;
      if (!match?.quick_generation_project_id)
        throw new Error(
          "Gallery project not found in this workspace. Check the workspace or omit project_id to start a new Quick project.",
        );
      quickProjectId = match.quick_generation_project_id;
    }
    const parameters = isRecord(body.parameters) ? body.parameters : null;
    const prompt =
      (typeof body.prompt === "string" ? body.prompt.trim() : "") ||
      (typeof parameters?.prompt === "string" ? parameters.prompt.trim() : "");
    const refs = await prepareQuickReferences(
      isRecord(body.input_assets) ? body.input_assets : undefined,
      requiredSlots,
      prompt,
      (url, kind) => {
        if (media === "image" && requireImageRequestId) {
          throw new Error(
            "Save hosted image references only if missing. Pass {url, material_id} from each workspace receipt, including the mask.",
          );
        }
        return persistQuickReference(client, workspaceId, url, kind);
      },
    );
    const normalizedParams =
      parameters &&
      typeof parameters.prompt === "string" &&
      refs.prompt !== prompt
        ? { ...parameters, prompt: refs.prompt }
        : parameters;
    return {
      ...body,
      ...(refs.prompt !== prompt && { prompt: refs.prompt }),
      ...(normalizedParams && { parameters: normalizedParams }),
      input_assets: refs.input_assets,
      workspace_id: workspaceId,
      ...(quickProjectId && { quick_generation_project_id: quickProjectId }),
      quick_generation_context: {
        version: 2,
        ...billing,
        media_type: media,
        workspace_id: workspaceId,
        ...(quickProjectId && { project_id: quickProjectId }),
        model: body.model,
        mode: body.mode,
        product_mode: body.mode,
        prompt_document: { kind: "tiptap-text", text: refs.prompt },
        reference_bindings: refs.reference_bindings,
        selected_assets: refs.selected_assets,
        required_slots: refs.required_slots,
        parameters: normalizedParams,
        input_assets: refs.input_assets ?? null,
      },
    };
  }

  async function readRecord(media_type: "image" | "video", task_id: string) {
    // The status endpoint can poll a provider. Verify membership first.
    if (client.authorizedWorkspaceId)
      await readQuickAttempts(client, media_type, task_id);
    const resp = await client.get<GenerationTask>(
      `/public/project/${media_type}/task/${encodeURIComponent(task_id)}`,
      client.authorizedWorkspaceId
        ? { workspace_id: client.authorizedWorkspaceId }
        : undefined,
    );
    if (resp.code !== 0 || !resp.data) throw new Error(formatApiError(resp));
    return resp.data;
  }

  async function readTask(media_type: "image" | "video", task_id: string) {
    const record = await readRecord(media_type, task_id);
    return resolveQuickTask(client, media_type, task_id, record);
  }

  async function prepareSubmission(
    media: "image" | "video",
    body: Record<string, unknown>,
    billing: z.infer<typeof billingChoice>,
    requestId?: string,
    approved?: ApprovedItem,
    catalog?: QuickModel[],
  ) {
    const prepared = await withQuickContext(
      media,
      body,
      billing,
      approved,
      catalog,
    );
    return () =>
      client.post<GenerationTask>(
        `/public/project/${media}/generate`,
        requestId
          ? { ...prepared, idempotency_key: `mcp:${requestId}` }
          : prepared,
      );
  }
  async function submit(...args: Parameters<typeof prepareSubmission>) {
    const send = await prepareSubmission(...args);
    return send();
  }
  return { readTask, readRecord, submit, prepareSubmission };
}

export function registerGenerationTools(
  server: McpServer,
  client: SoldyAPIClient,
  workspaceBound: boolean,
  webUrl: string,
  submitCopies: SubmitCopies,
  requireImageRequestId = false,
) {
  registerGenerationResult(server, webUrl);
  const quoteReminder =
    "Show the get_quote estimate and wait for user approval. The result card opens on submission, including count. Pass the returned jobs array directly to jobs_wait when nonempty. Reuse the card. Recheck only active IDs.";
  const settingsSchema = client.supportsLocalFileUploads ? localParams : params;
  const sharedSettings = {
    model: quoteQuery.shape.model,
    mode: quoteQuery.shape.mode,
    project_id: params.shape.project_id,
    prompt: params.shape.prompt,
    ratio: params.shape.ratio,
    parameters: quoteQuery.shape.parameters,
    input_assets: settingsSchema.shape.input_assets,
  };
  const mediaType = z.enum(["image", "video"]);
  const taskInput = { media_type: mediaType, job_id: z.string().min(1) };
  const { readTask, submit, prepareSubmission } = quickOperations(
    client,
    requireImageRequestId,
  );

  const videoSchema = z.strictObject({
    count: outputCount.optional(),
    billing: z
      .union([singleBilling, confirmedBilling])
      .describe("Unchanged billing from get_quote."),
    confirmed: z
      .literal(true)
      .optional()
      .describe(
        "Required when count exceeds 1, after the user approves the total.",
      ),
    ...sharedSettings,
    video_seconds: quoteQuery.shape.video_seconds,
    duration: params.shape.duration,
    resolution: params.shape.resolution,
    generate_audio: params.shape.generate_audio,
    negative_prompt: params.shape.negative_prompt,
  });
  server.registerTool(
    "create_video",
    {
      _meta: creationResultTemplate,
      description: `Create a Quick video. Set params.count for 1-6 videos with identical settings. For count above 1, pass the quoted prompt, references, settings, billing and confirmed=true. Use create_video_batch for different settings. Use general video generation for ads, UGC, product presentations and reference-based tasks when supported by the selected model. Check get_models (media_type=video) for each new or changed setup. Keep the requested duration when supported. Ask before changing explicit choices. ${quoteReminder}`,
      inputSchema: videoSchema
        .pick({ billing: true, confirmed: true })
        .extend({ params: settingsSchema }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ billing, confirmed, params: input }, { signal }) => {
      const registry = await quickModels(client, "video");
      const { count = 1, ...args } = videoSchema
        .omit({ billing: true, confirmed: true })
        .parse(visualFields("video", input, registry, "single"));
      checkQuantityFields(args.parameters);
      if (count > 1)
        return submitCopies(
          "video",
          args,
          count,
          billing,
          confirmed,
          signal,
          registry,
        );
      const { choice, approved } = quickApproval(
        singleBilling.parse(billing),
        args.model,
      );
      const { input_assets, ...controls } = args;
      const { prompt, project_id, ...settings } = videoRequest(controls);
      await resolveQuickSettings(
        client,
        { media_type: "video", ...settings, input_assets },
        { prompt },
        registry,
      );
      const resp = await submit(
        "video",
        buildVideoGenerateBody(args),
        choice,
        undefined,
        approved,
        registry,
      );
      if (resp.code !== 0 || !resp.data) {
        return errorResult(formatApiError(resp));
      }
      return {
        ...textResult(formatTask("video", resp.data)),
        structuredContent: {
          ...quickDetails({
            ...args,
            resolution:
              typeof args.resolution === "number"
                ? `${args.resolution}p`
                : args.resolution,
          }),
          prompt: args.prompt,
          kind: "video",
          ...jobReceipt(resp.data.id),
          status: resp.data.status,
          submitted: true,
        },
      };
    },
  );

  const imageSchema = z.strictObject({
    request_id: z
      .uuid()
      .optional()
      .describe(
        "UUID for one approved image submission. Keep it unchanged on retries.",
      ),
    billing: imageBilling.describe("Unchanged billing from get_quote."),
    ...sharedSettings,
    image_size: params.shape.image_size,
    quality: params.shape.quality,
    output_format: params.shape.output_format,
    count: imageCount.optional(),
  });
  server.registerTool(
    "create_image",
    {
      _meta: creationResultTemplate,
      description: `Create a Quick image. Use params.count for identical settings in one task, with the same count and billing as get_quote. Use create_image_batch for different settings. Check get_models (media_type=image) for valid model and mode combinations. ${quoteReminder} Use a fresh request_id per approved submission. If the outcome is uncertain, retry with the same request_id and identical inputs.`,
      inputSchema: imageSchema
        .pick({ billing: true, request_id: true })
        .extend({ params: settingsSchema }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: true,
      },
    },
    async ({ request_id, billing, params: input }) => {
      const registry = await quickModels(client, "image");
      const args = imageSchema
        .omit({ request_id: true, billing: true })
        .parse(visualFields("image", input, registry, "single"));
      checkQuantityFields(args.parameters);
      const quantity = args.count ?? 1;
      const { choice, approved } = quickApproval(billing, args.model);
      const approval = "count" in billing ? billing : undefined;
      if ((approval?.count ?? 1) !== quantity)
        throw new Error(
          "Image count differs from the approved quote. Get a new quote for this count.",
        );
      if (requireImageRequestId && !request_id) {
        const preparedId = randomUUID();
        return {
          ...errorResult(
            `No task was submitted. Use request_id ${preparedId} with these same approved inputs. Reuse that ID if the submission needs to be retried.`,
          ),
          structuredContent: { request_id: preparedId, submitted: false },
        };
      }
      let submission: ImageGenerateArgs;
      if (approval) {
        const quote = await quoteImage(
          client,
          imageRequest(args),
          quantity,
          registry,
        );
        const current = quote.billing;
        if (
          !("quote_id" in current) ||
          current.quote_id !== approval.quote_id ||
          current.workspace_id !== approval.workspace_id ||
          ("offer_campaign" in approval
            ? !("offer_campaign" in current) ||
              current.offer_campaign !== approval.offer_campaign
            : !("use_credits" in current))
        ) {
          const reason =
            "Image inputs, workspace or payment option changed. No new request was sent. Changes require a new quote and approval.";
          if (request_id) return uncertainImage(request_id, reason);
          throw new Error(reason);
        }
        if (!quote.can_afford) {
          if (request_id)
            return uncertainImage(
              request_id,
              `Insufficient credits for a new submission. Required: ${quote.estimated_credits}. Available: ${quote.available_credits}.`,
            );
          return insufficientCreditsResult({
            credits: quote.estimated_credits,
            available_credits: quote.available_credits,
          });
        }
        submission = {
          model: quote.model,
          mode: quote.mode,
          prompt: args.prompt,
          project_id: args.project_id,
          parameters: quote.parameters,
          count: quantity,
        };
      } else {
        const { prompt, project_id, ...settings } = imageRequest(args);
        const { parameters } = await resolveQuickSettings(
          client,
          quoteQuery
            .extend({ input_assets: settingsSchema.shape.input_assets })
            .parse({
              ...settings,
              media_type: "image",
              parameters: { ...settings.parameters, num_images: 1 },
            }),
          { prompt },
          registry,
        );
        const { num_images, ...controls } = parameters;
        submission = {
          model: args.model,
          mode: args.mode,
          prompt,
          project_id,
          ...(Object.keys(controls).length && { parameters: controls }),
          ...(num_images === 1 && { count: 1 }),
        };
      }
      validateMaskedImage(args);
      const send = await prepareSubmission(
        "image",
        buildImageGenerateBody({
          ...submission,
          input_assets: args.input_assets,
        }),
        choice,
        request_id,
        approved,
      );
      let resp: Awaited<ReturnType<typeof send>>;
      try {
        resp = await send();
      } catch (error) {
        if (
          !request_id ||
          (error instanceof SoldyHttpError &&
            error.status < 500 &&
            ![408, 409].includes(error.status))
        )
          throw error;
        return uncertainImage(
          request_id,
          error instanceof SoldyHttpError && error.status === 409
            ? "Image submission is still being processed."
            : "Could not read the image submission receipt.",
        );
      }
      if (
        request_id &&
        (!Number.isInteger(resp.code) ||
          (resp.code === 0 &&
            (typeof resp.data?.id !== "string" || !resp.data.id.trim())))
      )
        return uncertainImage(request_id, "Missing image submission receipt.");
      if (resp.code !== 0 || !resp.data)
        return errorResult(formatApiError(resp));
      return {
        ...textResult(formatTask("image", resp.data)),
        structuredContent: {
          ...quickDetails(args),
          prompt: args.prompt,
          ...(quantity > 1 && { num_images: quantity }),
          kind: "image",
          ...jobReceipt(resp.data.id),
          status: resp.data.status,
          submitted: true,
        },
      };
    },
  );

  server.registerTool(
    "show_quick_result",
    {
      description:
        "Display one image, video, speech or voice change result. Use the original job ID and media_type. Check voice clones with get_audio_voices.",
      inputSchema: {
        ...taskInput,
        media_type: z.enum([...mediaType.options, "audio"]),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: {
        ...appAndModel,
        ...resultTemplate,
        ui: { ...appAndModel.ui, ...resultTemplate.ui },
      },
    },
    async ({ media_type, job_id }) => {
      if (media_type === "audio") return audioResult(client, job_id);
      const task = await readTask(media_type, job_id);
      const details = quickDetails(task);
      const references = quickReferences(task);
      const result = generationResult(
        media_type,
        task,
        formatTask(media_type, {
          ...task,
          results: undefined,
          charged_cost: details.charged_cost,
          credit_cost: undefined,
        }),
      );
      return {
        ...result,
        structuredContent: {
          ...result.structuredContent,
          ...details,
          prompt: task.prompt,
          ...(task.num_images && { num_images: task.num_images }),
          ...(references.length && { references }),
          job_id,
          status_tool: "show_quick_result",
          media_variant: task.media_variant,
          media_expires_at: task.media_expires_at,
        },
      };
    },
  );

  server.registerTool(
    "delete_quick_task",
    {
      description:
        "Soft-delete one terminal Quick Generator task. Only deletes a task owned by the caller in the approved workspace for OAuth connections. Running tasks and unsettled image charges cannot be deleted. This does not cancel generation or refund credits.",
      inputSchema: taskInput,
      annotations: {
        readOnlyHint: false,
        openWorldHint: false,
        destructiveHint: true,
      },
    },
    async ({ media_type, job_id }) => {
      const resp = await client.delete(
        `/public/project/${media_type}/task/${encodeURIComponent(job_id)}`,
        client.authorizedWorkspaceId
          ? { params: { workspace_id: client.authorizedWorkspaceId } }
          : undefined,
      );
      if (resp.code !== 0) return errorResult(formatApiError(resp));
      return textResult(`Deleted ${media_type} task \`${job_id}\`.`);
    },
  );

  const derivedAnnotations = {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  };
  async function derive(
    media: "image" | "video",
    job_id: string,
    action: "retry" | "finalize-draft",
  ) {
    if (workspaceBound) await readQuickAttempts(client, media, job_id);
    const resp = await client.post<GenerationTask>(
      `/public/project/${media}/${action}`,
      { task_id: job_id },
    );
    if (resp.code !== 0 || !resp.data?.id)
      return errorResult(formatApiError(resp));
    return {
      ...textResult(formatTask(media, resp.data)),
      structuredContent: {
        media_type: media,
        ...jobReceipt(resp.data.id),
        status: resp.data.status,
      },
    };
  }
  server.registerTool(
    "finalize_quick_draft",
    {
      description:
        "Generate a final 1080p Quick video from an owned completed Seedance draft. Starts a new task and can spend credits. Require explicit approval.",
      inputSchema: { job_id: taskInput.job_id },
      annotations: derivedAnnotations,
    },
    async ({ job_id }) => derive("video", job_id, "finalize-draft"),
  );

  server.registerTool(
    "retry_quick_task",
    {
      description:
        "Retry an eligible terminal Quick Generator task. This starts a new attempt and can spend credits. Returns the new job ID in the original lineage.",
      inputSchema: taskInput,
      annotations: derivedAnnotations,
    },
    async ({ media_type, job_id }) => derive(media_type, job_id, "retry"),
  );
}
