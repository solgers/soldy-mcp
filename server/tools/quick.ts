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
  persistQuickReference,
  prepareQuickReferences,
} from "./quick-materials.js";

type TextBlock = { type: "text"; text: string };

interface ModelParam {
  key: string;
  type: string;
  required?: boolean;
  min_count?: number;
  values?: string[];
  min?: number;
  max?: number;
  default?: unknown;
  modes?: string[];
}

interface GenerationModelEntry {
  id: string;
  label: string;
  description?: string;
  provider: string;
  model_id: string;
  premium?: boolean;
  modes?: string[] | null;
  params?: Array<ModelParam | null> | null;
}

interface GenerationTask {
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

function formatModels(kind: "video" | "image", models: GenerationModelEntry[]) {
  if (models.length === 0) return `No ${kind} models available.`;

  const lines = [
    `${kind === "video" ? "Video" : "Image"} model registry`,
    "",
    "| ID | Label | Provider | Modes | Key params |",
    "|---|---|---|---|---|",
  ];

  for (const model of models) {
    const params = Array.isArray(model.params) ? model.params : [];
    const modes = Array.isArray(model.modes) ? model.modes : [];
    const keyParams = params
      .filter(
        (param): param is ModelParam =>
          param !== null && (param.required || param.default !== undefined),
      )
      .map((param) =>
        param.default === undefined
          ? param.key
          : `${param.key}=${JSON.stringify(param.default)}`,
      )
      .slice(0, 8)
      .join(", ");
    lines.push(
      `| \`${model.id}\` | ${model.label} | ${model.provider} | ${modes.join(", ")} | ${keyParams || "-"} |`,
    );
  }

  lines.push("");
  lines.push(
    "Use the model `id` as `model`, one listed mode as `mode`, and put registry-specific values under `parameters` / `input_assets`.",
  );
  return lines.join("\n");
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
  resolution?: string;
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

function buildImageGenerateBody(args: {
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
}): Record<string, unknown> {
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

export function registerGenerationTools(
  server: McpServer,
  client: SoldyAPIClient,
  workspaceBound: boolean,
  webUrl: string,
  requireImageRequestId = false,
) {
  registerGenerationResult(server, webUrl);
  const referenceHelp = workspaceBound
    ? " Hosted references are saved to the authorized workspace before generation. To reuse a saved upload, supply {url, material_id}. An optional reference_key identifies a prompt mention."
    : "";
  const mediaType = z.enum(["image", "video"]);
  const taskInput = { media_type: mediaType, task_id: z.string().min(1) };
  async function withQuickContext(
    media: "image" | "video",
    body: Record<string, unknown>,
  ) {
    if (!workspaceBound) return body;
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
    const requiredSlots = new Set<string>();
    if (
      media === "video" &&
      (body.mode === "video_edit" || body.mode === "video_extend")
    ) {
      const registry = await client.get<GenerationModelEntry[]>(
        "/public/video/models",
      );
      if (registry.code !== 0) throw new Error(formatApiError(registry));
      const model = registry.data?.find((entry) => entry.id === body.model);
      if (!model)
        throw new Error("The selected Quick video model is unavailable.");
      for (const param of model.params ?? []) {
        if (
          param?.type === "file" &&
          (param.required || (param.min_count ?? 0) > 0) &&
          (!param.modes?.length || param.modes.includes(body.mode))
        )
          requiredSlots.add(param.key);
      }
    }
    const refs = await prepareQuickReferences(
      isRecord(body.input_assets) ? body.input_assets : undefined,
      requiredSlots,
      prompt,
      (url, kind) => {
        if (media === "image" && requireImageRequestId) {
          throw new Error(
            "Save hosted image references to the workspace first. Pass each upload receipt's material_id and URL so the same reference is available on retry.",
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

  async function readAttempts(media_type: "image" | "video", task_id: string) {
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

  async function readTask(media_type: "image" | "video", task_id: string) {
    // The status endpoint can poll a provider. Verify membership first.
    if (client.authorizedWorkspaceId) await readAttempts(media_type, task_id);
    const resp = await client.get<GenerationTask>(
      `/public/project/${media_type}/task/${encodeURIComponent(task_id)}`,
      client.authorizedWorkspaceId
        ? { workspace_id: client.authorizedWorkspaceId }
        : undefined,
    );
    if (resp.code !== 0 || !resp.data) throw new Error(formatApiError(resp));
    return resp.data;
  }

  server.registerTool(
    "get_quick_models",
    {
      description:
        "List the enabled Quick Generator models, modes and parameters for the requested media type. Use the returned IDs when configuring create_image or create_video.",
      inputSchema: { media_type: mediaType },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
    },
    async ({ media_type }) => {
      const resp = await client.get<GenerationModelEntry[]>(
        `/public/${media_type}/models`,
      );
      if (resp.code !== 0 || !resp.data)
        return errorResult(formatApiError(resp));
      return textResult(formatModels(media_type, resp.data));
    },
  );

  server.tool(
    "create_video",
    "Submit a unified Quick Generation video task via /public/project/video/generate. A product ad made from a Quick output image belongs in Marketing Studio. A price inquiry never calls this submission tool. Call get_quick_models (media_type=video) first when you need valid model/mode/parameter combinations.",
    {
      model: z
        .string()
        .describe("Model registry id, e.g. seedance-2.0 or kling-2.6."),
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
      duration: z.number().int().optional(),
      ratio: z.string().optional(),
      resolution: z.string().optional(),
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
        inputAssets = workspaceBound
          ? args.input_assets
          : await resolveInputAssets(client, args.input_assets);
      } catch (err) {
        return errorResult(
          `Failed to process input assets: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const resp = await client.post<GenerationTask>(
        "/public/project/video/generate",
        await withQuickContext(
          "video",
          buildVideoGenerateBody({ ...args, input_assets: inputAssets }),
        ),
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
        `Registry-specific media slots such as image_urls.${referenceHelp}`,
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
        inputAssets = workspaceBound
          ? args.input_assets
          : await resolveInputAssets(client, args.input_assets);
      } catch (err) {
        return errorResult(
          `Failed to process input assets: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const body = await withQuickContext(
        "image",
        buildImageGenerateBody({ ...args, input_assets: inputAssets }),
      );
      try {
        const resp = await client.post<GenerationTask>(
          "/public/project/image/generate",
          request_id ? { ...body, idempotency_key: `mcp:${request_id}` } : body,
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
          ? await readAttempts(media_type, task_id)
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

  if (workspaceBound) return;

  server.registerTool(
    "retry_quick_task",
    {
      description:
        "Retry an eligible terminal Quick Generator task. This starts a new attempt and can spend credits. Returns the new task ID in the original lineage.",
      inputSchema: taskInput,
      annotations: {
        readOnlyHint: false,
        openWorldHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    async ({ media_type, task_id }) => {
      const resp = await client.post<GenerationTask>(
        `/public/project/${media_type}/retry`,
        { task_id },
      );
      if (resp.code !== 0 || !resp.data)
        return errorResult(formatApiError(resp));
      return textResult(formatTask(media_type, resp.data));
    },
  );
}
