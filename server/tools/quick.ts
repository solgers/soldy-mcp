import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SoldyAPIClient, SoldyHttpError } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import { resolveUrls } from "../api/files.js";
import { appAndModel } from "../ui/resources.js";
import {
  generationResult,
  registerGenerationResult,
  resultTemplate,
} from "../ui/results.js";
import {
  quickQuery,
  quickResolution,
  videoResolution,
} from "./quick-filter.js";
import {
  persistQuickReference,
  prepareQuickReferences,
} from "./quick-materials.js";
import { modelCatalog, queryQuickModels, quickModels } from "./quick-models.js";
import { quoteQuery, quoteQuick } from "./quick-quote.js";

export const billingChoice = z
  .union([
    z.strictObject({ offer_campaign: z.string().trim().min(1) }),
    z.strictObject({ use_credits: z.literal(true) }),
  ])
  .optional()
  .describe(
    "Pass the billing object from the approved quote. Never replace an expired free offer with credits without fresh approval.",
  );

function hasSavedIdentity(assets: Record<string, unknown> | undefined) {
  return Object.values(assets ?? {}).some((v) =>
    (Array.isArray(v) ? v : [v]).some(
      (item) =>
        isRecord(item) && ("source_type" in item || "source_id" in item),
    ),
  );
}

type TextBlock = { type: "text"; text: string };

export interface GenerationTask {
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
  charged_cost?: number;
  credit_cost?: number | null;
  retry_number?: number;
  created_at?: string;
}

const JSON_OBJECT_SCHEMA = z.record(z.string(), z.unknown());

function textBlock(text: string): TextBlock {
  return { type: "text", text };
}

function textResult(text: string): { content: TextBlock[] } {
  return { content: [textBlock(text)] };
}

function errorResult(text: string): { content: TextBlock[]; isError: true } {
  return { content: [textBlock(text)], isError: true };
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

async function resolveInputAssetValue(
  client: SoldyAPIClient,
  value: unknown,
): Promise<unknown> {
  if (typeof value === "string") {
    const [resolved] = await resolveUrls(client, [value]);
    return resolved ?? value;
  }
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) => resolveInputAssetValue(client, item)),
    );
  }
  if (isRecord(value)) {
    const resolved: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      resolved[key] = await resolveInputAssetValue(client, entry);
    }
    return resolved;
  }
  return value;
}

async function resolveInputAssets(
  client: SoldyAPIClient,
  assets: Record<string, unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (!assets) return undefined;
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(assets)) {
    resolved[key] = await resolveInputAssetValue(client, value);
  }
  return resolved;
}

// A masked edit inherits its dimensions from the first image. Keep receipts
// intact for workspace binding. Legacy stdio sends URL strings directly.
function maskedImageAssets(args: ImageGenerateArgs, workspaceBound: boolean) {
  const assets = args.input_assets;
  if (!assets || assets.image_mask_url === undefined) return assets;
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
  if (workspaceBound) return assets;
  const url = (item: unknown) => (isRecord(item) ? item.url : item);
  return { ...assets, image_urls: images.map(url), image_mask_url: url(mask) };
}

function formatTask(kind: "video" | "image", task: GenerationTask): string {
  const lines = [
    `${kind === "video" ? "Video" : "Image"} task: \`${scalar(task.id)}\``,
    `Status: ${scalar(task.status)}`,
    `Project: \`${scalar(task.project_id)}\``,
    `Lineage: \`${scalar(task.lineage_id)}\``,
    `Model: ${scalar(task.model)} (${scalar(task.provider)})`,
    `Mode: ${scalar(task.mode)}`,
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
  num_images?: number;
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
  if (args.num_images !== undefined) body.num_images = args.num_images;
  if (args.parameters) body.parameters = args.parameters;
  if (args.input_assets) body.input_assets = args.input_assets;
  return body;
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

// Share workspace binding, billing and task lookup with the CLI.
export function quickOperations(
  client: SoldyAPIClient,
  workspaceBound = false,
  requireImageRequestId = false,
) {
  async function withQuickContext(
    media: "image" | "video",
    body: Record<string, unknown>,
    billing: z.infer<typeof billingChoice>,
  ) {
    // Group IDs and their input profiles are resolved by the API only with a
    // Quick context. Preserve the legacy stdio request for concrete models.
    const needsSlots =
      media === "video" &&
      (body.mode === "video_edit" || body.mode === "video_extend");
    const controls = isRecord(body.parameters) ? body.parameters : {};
    const usesWorkspace =
      workspaceBound ||
      !!billing ||
      hasSavedIdentity(
        isRecord(body.input_assets) ? body.input_assets : undefined,
      ) ||
      controls.draft === true;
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
    const registry =
      media === "video" && (!workspaceBound || needsSlots || needsResolution)
        ? await quickModels(client, "video")
        : [];
    const selected = registry.find((entry) => entry.id === body.model);
    const requiredSlots = new Set<string>();
    if ((needsSlots || needsResolution) && typeof body.mode === "string") {
      // Older drafts may still refer to a concrete provider ID.
      let model = selected;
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
    if (!usesWorkspace && !selected?.input_profiles?.length) return body;
    let quickProjectId: string | undefined;
    if (typeof body.project_id === "string") {
      // A caller may continue a gallery already visible in this workspace.
      const history = await client.get<
        { project_id: string; quick_generation_project_id?: string }[]
      >(`/public/project/${media}/tasks`, {
        workspace_id: await client.getDefaultWorkspaceId(),
        project_id: body.project_id,
        page_size: "1",
      });
      const match =
        history.code === 0 && Array.isArray(history.data)
          ? history.data.find((task) => task.project_id === body.project_id)
          : undefined;
      if (!match?.quick_generation_project_id)
        throw new Error(
          "Gallery project not found in the authorized workspace.",
        );
      quickProjectId = match.quick_generation_project_id;
    }
    const workspaceId = await client.getDefaultWorkspaceId();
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
        return persistQuickReference(client, url, kind);
      },
    );
    return {
      ...body,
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
        prompt_document: { kind: "tiptap-text", text: prompt },
        reference_bindings: refs.reference_bindings,
        selected_assets: refs.selected_assets,
        required_slots: refs.required_slots,
        parameters,
        input_assets: refs.input_assets ?? null,
      },
    };
  }

  async function readTask(media_type: "image" | "video", task_id: string) {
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

  async function submit(
    media: "image" | "video",
    body: Record<string, unknown>,
    billing: z.infer<typeof billingChoice>,
    requestId?: string,
  ) {
    const prepared = await withQuickContext(media, body, billing);
    return client.post<GenerationTask>(
      `/public/project/${media}/generate`,
      requestId
        ? { ...prepared, idempotency_key: `mcp:${requestId}` }
        : prepared,
    );
  }
  return { readTask, submit };
}

export function registerGenerationTools(
  server: McpServer,
  client: SoldyAPIClient,
  workspaceBound: boolean,
  webUrl: string,
  requireImageRequestId = false,
) {
  registerGenerationResult(server, webUrl);
  const referenceHelp =
    " For saved uploads use {url, material_id}. For existing products, avatars, setups or Quick outputs use {url, source_type, source_id} with product, avatar, setup or generation. Optional product_urls selects extra product views. output_index selects a generated output. reference_key binds a prompt mention.";
  const mediaType = z.enum(["image", "video"]);
  const taskInput = { media_type: mediaType, task_id: z.string().min(1) };
  const { readTask, submit } = quickOperations(
    client,
    workspaceBound,
    requireImageRequestId,
  );

  server.registerTool(
    "get_quick_models",
    {
      description:
        "Read the live Quick catalog. Supply the user's explicit constraints together to filter compatible models and modes, with exclusion reasons. Omit filters to browse, or pass model for details. Duration is output seconds. No generation or charge.",
      inputSchema: quickQuery.extend({
        include_styles: z
          .boolean()
          .optional()
          .describe(
            "Include available Soul 2 style IDs and previews for image generation.",
          ),
      }),
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
    },
    async ({ include_styles, ...query }) => {
      const catalog = await queryQuickModels(client, query);
      const result = modelCatalog(query.media_type, catalog);
      if (!include_styles) return result;
      if (
        query.media_type !== "image" ||
        !catalog.models.some(
          (m) =>
            m.provider === "higgsfield" || (m.template_id ?? m.id) === "soul-2",
        )
      )
        return errorResult(
          "Select an available Soul 2 image model for styles.",
        );
      const response = await client.get("/public/project/image/soul2/styles");
      if (response.code !== 0) return errorResult(formatApiError(response));
      const styles = z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            description: z.string().optional(),
            preview_url: z.string().optional(),
          }),
        )
        .parse(response.data);
      return {
        content: [...result.content, textBlock(jsonBlock({ styles }))],
        structuredContent: { ...result.structuredContent, styles },
      };
    },
  );

  server.registerTool(
    "get_quick_quote",
    {
      description:
        "Check Quick pricing, available credits and free limits for one configuration without submitting. Supply the exact model, mode, settings and reference slots. Use the returned billing choice only after approval.",
      inputSchema: quoteQuery,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (query) => quoteQuick(client, query),
  );

  server.tool(
    "create_video",
    "Submit a unified Quick Generation video task via /public/project/video/generate. A product ad made from a Quick output image belongs in Marketing Studio. A price inquiry never calls this submission tool. Read get_quick_models (media_type=video) for each new setup or change in inputs. Use the requested seconds when supported and ask before changing an explicit choice.",
    {
      billing: billingChoice,
      model: z
        .string()
        .describe("Current Quick model ID from get_quick_models."),
      mode: z
        .string()
        .describe(
          "Mode from get_quick_models (media_type=video), e.g. text_to_video, references, keyframes, image_to_video.",
        ),
      project_id: z
        .string()
        .optional()
        .describe(
          "Optional vproj_* gallery project id. Omit to create a new gallery unit.",
        ),
      prompt: z.string().optional(),
      duration: z
        .number()
        .int()
        .optional()
        .describe(
          "Output seconds. Preserve the requested duration when supported by the selected mode and input profile in get_quick_models. Never silently shorten to the default.",
        ),
      ratio: z.string().optional(),
      resolution: quickResolution,
      generate_audio: z.boolean().optional(),
      negative_prompt: z.string().optional(),
      parameters: JSON_OBJECT_SCHEMA.optional().describe(
        "Registry-specific scalar parameters. Top-level fields above override duplicates.",
      ),
      input_assets: JSON_OBJECT_SCHEMA.optional().describe(
        `Registry-specific media slots such as image_url, video_url, audio_url, first_image_url and last_image_url.${referenceHelp}`,
      ),
    },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    async (args) => {
      let inputAssets: Record<string, unknown> | undefined;
      try {
        inputAssets =
          workspaceBound || hasSavedIdentity(args.input_assets)
            ? args.input_assets
            : await resolveInputAssets(client, args.input_assets);
      } catch (err) {
        return errorResult(
          `Failed to process input assets: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const resp = await submit(
        "video",
        buildVideoGenerateBody({ ...args, input_assets: inputAssets }),
        args.billing,
      );
      if (resp.code !== 0 || !resp.data) {
        return errorResult(formatApiError(resp));
      }
      return textResult(
        `${formatTask("video", resp.data)}\n\nPoll with open_quick_result (media_type=video). Generation typically takes 1-3 minutes.`,
      );
    },
  );

  server.tool(
    "create_image",
    "Submit an approved Quick Generation image task via /public/project/image/generate. Call get_quick_models (media_type=image) for valid model and mode combinations. Use a separate request_id for each approved submission. After an uncertain result, retry with the same request_id and exactly the same inputs.",
    {
      request_id: z
        .uuid()
        .optional()
        .describe(
          "UUID for one approved image submission. Keep it unchanged on retries.",
        ),
      billing: billingChoice,
      model: z
        .string()
        .describe("Model registry id, e.g. gpt-image-2 or gemini-3-pro-image."),
      mode: z
        .string()
        .describe(
          "Mode from get_quick_models (media_type=image), e.g. text_to_image or image_to_image.",
        ),
      project_id: z
        .string()
        .optional()
        .describe(
          "Optional improj_* gallery project id. Omit to create a new gallery unit.",
        ),
      prompt: z.string().optional(),
      image_size: z.string().optional(),
      quality: z.string().optional(),
      ratio: z.string().optional(),
      output_format: z.string().optional(),
      num_images: z.number().int().optional(),
      parameters: JSON_OBJECT_SCHEMA.optional().describe(
        "Registry-specific scalar parameters. Top-level fields above override duplicates.",
      ),
      input_assets: JSON_OBJECT_SCHEMA.optional().describe(
        `Use image_urls for ordered references. For models with supports_image_mask, put the base image first and pass a single image_mask_url separately. Omit size and ratio for masked edits.${requireImageRequestId && workspaceBound ? " Use saved workspace receipts for every image and mask." : ""}${referenceHelp}`,
      ),
    },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    async ({ request_id, ...args }) => {
      if (requireImageRequestId && !request_id) {
        const preparedId = randomUUID();
        return {
          ...errorResult(
            `No task was submitted. Use request_id ${preparedId} with these same approved inputs. Reuse that ID if the submission needs to be retried.`,
          ),
          structuredContent: { request_id: preparedId, submitted: false },
        };
      }
      let inputAssets: Record<string, unknown> | undefined;
      try {
        const saved =
          workspaceBound ||
          hasSavedIdentity(args.input_assets) ||
          !!args.billing;
        const assets = maskedImageAssets(args, saved);
        inputAssets = saved ? assets : await resolveInputAssets(client, assets);
      } catch (err) {
        return errorResult(
          `Failed to process input assets: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        const resp = await submit(
          "image",
          buildImageGenerateBody({ ...args, input_assets: inputAssets }),
          args.billing,
          request_id,
        );
        if (resp.code !== 0 || !resp.data) {
          return errorResult(formatApiError(resp));
        }
        return textResult(
          `${formatTask("image", resp.data)}\n\nPoll with open_quick_result (media_type=image). Generation typically takes 1-4 minutes.`,
        );
      } catch (error) {
        if (
          request_id &&
          error instanceof SoldyHttpError &&
          error.status === 409
        ) {
          return errorResult(
            `Image submission ${request_id} is still being processed. Retry with the same request_id and inputs after a short wait.`,
          );
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "open_quick_result",
    {
      description:
        "Read a Quick Generator task and display its completed media. Use the task ID and media type from the original generation.",
      inputSchema: taskInput,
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
    async ({ media_type, task_id }) => {
      const task = await readTask(media_type, task_id);
      const result = generationResult(
        media_type,
        task,
        formatTask(media_type, task),
      );
      return {
        ...result,
        structuredContent: {
          ...result.structuredContent,
          task_id,
          status_tool: "open_quick_result",
        },
      };
    },
  );

  server.registerTool(
    "get_quick_tasks",
    {
      description:
        "Get Quick Generator tasks of one media type. Omit task_id to browse with pagination and optional project filter, or supply task_id with media_type for one exact match. Set include_attempts=true with task_id to return every attempt in that task's retry history instead of polling its current status. Do not combine task_id with browse filters. Always returns an items array. Use open_quick_result to display a result card.",
      inputSchema: {
        media_type: mediaType,
        task_id: taskInput.task_id.optional(),
        include_attempts: z.boolean().optional(),
        page: z.number().int().optional(),
        page_size: z.number().int().optional(),
        project_id: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
    },
    async ({
      media_type,
      task_id,
      include_attempts,
      page,
      page_size,
      project_id,
    }) => {
      if (include_attempts && !task_id)
        return errorResult("include_attempts requires task_id.");
      if (task_id) {
        if ([page, page_size, project_id].some((value) => value !== undefined))
          return errorResult(
            "Use task_id with media_type and optional include_attempts, or omit task_id to browse with filters.",
          );
        const items = include_attempts
          ? await readQuickAttempts(client, media_type, task_id)
          : [await readTask(media_type, task_id)];
        const payload = { items, total_count: items.length, page: 1 };
        return {
          structuredContent: payload,
          ...textResult(JSON.stringify(payload)),
        };
      }
      const params: Record<string, string> = {
        page: String(page ?? 1),
        page_size: String(page_size ?? 20),
      };
      if (client.authorizedWorkspaceId)
        params.workspace_id = client.authorizedWorkspaceId;
      if (project_id) params.project_id = project_id;
      const resp = await client.get<GenerationTask[]>(
        `/public/project/${media_type}/tasks`,
        params,
      );
      if (resp.code !== 0) return errorResult(formatApiError(resp));
      const tasks = resp.data ?? [];
      const payload = {
        items: tasks,
        total_count: resp.page?.total_count ?? tasks.length,
        page: page ?? 1,
      };
      return {
        structuredContent: payload,
        ...textResult(JSON.stringify(payload)),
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
    async ({ media_type, task_id }) => {
      const resp = await client.delete(
        `/public/project/${media_type}/task/${encodeURIComponent(task_id)}`,
        client.authorizedWorkspaceId
          ? { params: { workspace_id: client.authorizedWorkspaceId } }
          : undefined,
      );
      if (resp.code !== 0) return errorResult(formatApiError(resp));
      return textResult(`Deleted ${media_type} task \`${task_id}\`.`);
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
    task_id: string,
    action: "retry" | "finalize-draft",
  ) {
    if (workspaceBound) await readQuickAttempts(client, media, task_id);
    const resp = await client.post<GenerationTask>(
      `/public/project/${media}/${action}`,
      { task_id },
    );
    if (resp.code !== 0 || !resp.data?.id)
      return errorResult(formatApiError(resp));
    return {
      ...textResult(formatTask(media, resp.data)),
      structuredContent: {
        media_type: media,
        task_id: resp.data.id,
        status: resp.data.status,
      },
    };
  }
  server.registerTool(
    "finalize_quick_draft",
    {
      description:
        "Generate a final 1080p Quick video from an owned completed Seedance draft. Starts a new task and can spend credits. Require explicit approval.",
      inputSchema: { task_id: taskInput.task_id },
      annotations: derivedAnnotations,
    },
    async ({ task_id }) => derive("video", task_id, "finalize-draft"),
  );

  server.registerTool(
    "retry_quick_task",
    {
      description:
        "Retry an eligible terminal Quick Generator task. This starts a new attempt and can spend credits. Returns the new task ID in the original lineage.",
      inputSchema: taskInput,
      annotations: derivedAnnotations,
    },
    async ({ media_type, task_id }) => derive(media_type, task_id, "retry"),
  );
}
