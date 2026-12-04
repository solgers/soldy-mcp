import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../../api/client.js";
import { insufficientCreditsResult } from "../../api/errors.js";
import { appAndModel } from "../../ui/resources.js";
import { generationResult, resultTemplate } from "../../ui/results.js";

import { fileInput, storeChatVideo, storeLocalVideo } from "./video-input.js";
import { registerVideoPicker } from "./video-picker.js";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const httpsUrl = z.url({ protocol: /^https$/ });
const outputSettings = z.object({
  model: z.string().trim().min(1),
  resolution: z.enum(["480p", "720p", "1080p"]),
  ratio: z.enum(["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"]),
  keep_original_bgm: z.boolean(),
});
const edit = z.object({
  images: z
    .array(
      z.object({
        type: z.enum(["product", "avatar", "reference"]),
        url: httpsUrl,
        reference_key: z.string().trim().min(1).max(64).optional(),
      }),
    )
    .max(30)
    .default([]),
  user_input: z.string().trim().max(4000).default(""),
  ...outputSettings.partial().shape,
});
// Match the Studio editor: keep existing keys, number fresh selections in
// order, and don't reuse a dangling mention from a previously keyed selection.
function prepareRecastInputs(changes: z.infer<typeof edit>) {
  const mentions = new Set<string>();
  const user_input = changes.user_input.replace(
    /(?<!\w)@(?:material:\[Image ([1-9]\d*)\]|Image[ \t]*([1-9]\d*)(?!\w))/gi,
    (_, canonical: string | undefined, typed: string | undefined) => {
      const key = `Image ${canonical ?? typed}`;
      mentions.add(key);
      return `@material:[${key}]`;
    },
  );
  const reserved = new Set(
    changes.images.flatMap((image) =>
      image.reference_key ? [image.reference_key] : [],
    ),
  );
  if (reserved.size) for (const key of mentions) reserved.add(key);
  let next = 1;
  const images = changes.images.map((image) => {
    if (image.reference_key) return image;
    while (reserved.has(`Image ${next}`)) next++;
    return { ...image, reference_key: `Image ${next++}` };
  });
  const keys = new Set(images.map((image) => image.reference_key));
  const missing = [...mentions].find((key) => !keys.has(key));
  return {
    inputs: { ...changes, images, user_input },
    missing: missing
      ? `Referenced image is missing: ${missing}. Reuse the selected image and its reference key, then request a fresh quote.`
      : !images.length && !user_input
        ? "Add replacement media or describe what to replace."
        : undefined,
  };
}
const reference = z.object({
  id,
  status: z.string(),
  workspace_id: z.string().optional(),
  metadata: z.object({ template_id: id.optional() }).nullish(),
  failure_reason: z.string().optional(),
  error_message: z.string().optional(),
});
function data<T>(response: ApiResponse, schema: z.ZodType<T>) {
  if (response.code !== 0)
    throw new Error(
      response.msg || response.msg_code || "Soldy request failed.",
    );
  return schema.parse(response.data);
}
function result(value: Record<string, unknown>): CallToolResult {
  return {
    structuredContent: value,
    content: [{ type: "text", text: JSON.stringify(value) }],
  };
}
function referenceResult(response: ApiResponse, workspace: string | undefined) {
  const ref = data(response, reference);
  if (workspace && ref.workspace_id !== workspace)
    throw new Error("Reference not found in the authorized workspace.");
  return result({
    reference_id: ref.id,
    status: ref.status,
    template_id: ref.metadata?.template_id,
    error: ref.error_message || ref.failure_reason,
  });
}
type Quote = {
  id: string;
  credits: number;
  expires: number;
  workspace_id: string;
  template_id: string;
  reference: string;
  data: z.infer<typeof edit> &
    z.infer<typeof outputSettings> & { duration: number };
  submitting?: boolean;
  task?: { task_id: string; project_id: string; status: string };
};
const accepted = z.object({ task_id: id, project_id: id, status: z.string() });
export function registerRecastGeneration(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
  const quotes = new Map<string, Quote>();
  const scope = client.authorizedWorkspaceId
    ? { workspace_id: client.authorizedWorkspaceId }
    : undefined;
  async function importSource(
    url: string,
    workspace: string,
    caption?: string,
    uploaded = false,
  ) {
    return referenceResult(
      await client.post("/public/recast/references", {
        workspace_id: workspace,
        source_url: url,
        ...(uploaded ? { source_type: "user_upload" } : {}),
        ...(caption ? { caption: caption.slice(0, 200) } : {}),
      }),
      client.authorizedWorkspaceId,
    );
  }
  const videoCaption = (name: string) =>
    basename(name)
      .trim()
      .replace(/\.(mp4|mov|mkv)$/i, "");
  registerVideoPicker(server, client, (url, workspace, name) =>
    importSource(url, workspace, videoCaption(name), true),
  );
  server.registerTool(
    "import_recast_video",
    {
      title: "Import Recast reference video",
      description:
        "Import the original video already supplied for Recast. Pass exactly one source: the host-provided video in file, an accessible HTTPS video in source_url, or (local stdio only) the actual attachment path in local_path. Never invent a URL or ask for the video twice. If the attachment is inaccessible, use show_recast_video_upload. Returns reference_id; use get_recast_reference for template_id. Never starts generation.",
      inputSchema: {
        file: fileInput.optional(),
        ...(client.supportsLocalFileUploads
          ? { local_path: z.string().trim().min(1).optional() }
          : {}),
        source_url: httpsUrl.optional(),
        caption: z.string().trim().max(200).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      _meta: { "openai/fileParams": ["file"] },
    },
    async ({ source_url, local_path, file, caption }) => {
      if ([source_url, local_path, file].filter(Boolean).length !== 1)
        throw new Error(
          "Pass one actual attachment or HTTPS video. If inaccessible, open show_recast_video_upload.",
        );
      const workspace = await client.getDefaultWorkspaceId();
      if (source_url) return importSource(source_url, workspace, caption);
      const url = file
        ? await storeChatVideo(client, file)
        : await storeLocalVideo(client, local_path ?? "");
      return importSource(
        url,
        workspace,
        caption ?? videoCaption(file?.file_name ?? local_path ?? ""),
        true,
      );
    },
  );
  server.registerTool(
    "get_recast_reference",
    {
      description:
        "Read the processing state of a reference imported by import_recast_video. Returns template_id when ready, or an import failure. Does not start video generation.",
      inputSchema: { reference_id: id },
      annotations: { readOnlyHint: true },
      _meta: appAndModel,
    },
    async ({ reference_id }) =>
      referenceResult(
        await client.get(`/public/recast/references/${reference_id}`, scope),
        client.authorizedWorkspaceId,
      ),
  );
  server.registerTool(
    "quote_recast_generation",
    {
      description:
        "Quote one real Studio render. Use the selected original Studio template ID, approved assets and instructions. For a price check, only template_id is required. A prompt or selected image is needed to generate. Fresh images are numbered in selection order. Preserve existing reference_key values. If a referenced image is missing, return the estimate without a quote ID. Supply the missing input and quote again before generation. Published recipe images may be reused when requested. Omit settings the user left open to use template and Studio defaults. Validate explicit settings through Studio pricing. Check available credits before approval. Insufficient funds return the estimate and balance without a quote ID; do not submit. Show the workspace, inputs and estimated credits. Soldy calculates the actual cost when it accepts the task.",
      inputSchema: { template_id: id, ...edit.shape },
      annotations: { readOnlyHint: true },
      _meta: {
        ui: { visibility: ["app", "model"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ template_id, ...changes }) => {
      if (scope && !template_id.startsWith("rctpl_"))
        throw new Error("Select a published or imported Studio template.");
      const template = data(
        await client.get(`/public/recast/templates/${template_id}`),
        z.object({
          video_url: httpsUrl,
          duration_ms: z.number().int().positive(),
          recreate_payload: z
            .object({
              model: z.string().nullish(),
              resolution: z.string().nullish(),
              ratio: z.string().nullish(),
              keep_original_bgm: z.boolean().nullish(),
            })
            .nullish(),
        }),
      );
      const recipe = template.recreate_payload;
      const settings = outputSettings.parse({
        model: changes.model ?? (recipe?.model || "doubao-seedance-2-5-260628"),
        resolution: changes.resolution ?? (recipe?.resolution || "720p"),
        ratio: changes.ratio ?? (recipe?.ratio || "9:16"),
        keep_original_bgm:
          changes.keep_original_bgm ?? recipe?.keep_original_bgm ?? false,
      });
      // Match the output duration used by Recast task acceptance.
      const model = settings.model.toLowerCase();
      const maxSeconds = [
        "doubao-seedance-2-5-260628",
        "seedance-2.5",
        "kling-4-edit",
      ].includes(model)
        ? 30
        : 15;
      const tailMs = model === "kling-4-edit" ? 0 : 200;
      if (model === "kling-4-edit" && settings.resolution === "480p")
        throw new Error(
          "Kling 4 Edit supports 720p or 1080p. Confirm a supported resolution before quoting again.",
        );
      if (
        template.duration_ms < 4000 ||
        template.duration_ms > maxSeconds * 1000 + tailMs
      )
        throw new Error(
          `Reference is ${template.duration_ms / 1000}s. ${settings.model} accepts reference clips from 4s to ${(maxSeconds * 1000 + tailMs) / 1000}s. Keep the original and ask before trimming or switching models.`,
        );
      const duration = Math.min(
        maxSeconds,
        Math.ceil(template.duration_ms / 1000),
      );
      const estimate = await client.post("/public/credits/video-estimate", {
        type: "recast",
        duration,
        template_duration_ms: template.duration_ms,
        model: settings.model,
        resolution: settings.resolution,
      });
      if (
        estimate.code !== 0 &&
        estimate.msg === "invalid Recast template duration"
      )
        throw new Error(
          `Pricing rejected the settings: model ${settings.model}, ${settings.resolution}, reference ${template.duration_ms}ms, output ${duration}s. No quote was issued; verify MCP/API versions before changing the clip.`,
        );
      const { credits } = data(
        estimate,
        z.object({
          credits: z.number().int().nonnegative(),
        }),
      );
      const available = await client.availableCredits();
      if (credits > 0 && available < credits)
        return insufficientCreditsResult(webUrl, {
          credits,
          available_credits: available,
        });
      const configuration = prepareRecastInputs(changes);
      if (configuration.missing) {
        return result({
          status: "estimate_only",
          submitted: false,
          credits,
          available_credits: available,
          missing_input: configuration.missing,
          template_id,
        });
      }
      for (const [key, q] of quotes)
        if (q.expires <= Date.now() && !q.submitting) quotes.delete(key);
      if (quotes.size >= 100)
        throw new Error("Too many active quotes. Please try again later.");
      const quote: Quote = {
        id: randomUUID(),
        expires: Date.now() + 15 * 60_000,
        credits,
        template_id,
        workspace_id: await client.getDefaultWorkspaceId(),
        reference: template.video_url,
        data: { ...configuration.inputs, ...settings, duration },
      };
      quotes.set(quote.id, quote);
      return result({
        quote_id: quote.id,
        available_credits: available,
        expires_at: new Date(quote.expires).toISOString(),
        credits,
        workspace_id: quote.workspace_id,
        template_id,
        reference: quote.reference,
        settings: quote.data,
      });
    },
  );
  server.registerTool(
    "generate_recast_video",
    {
      title: "Generate Recast video",
      description:
        "Create one paid Recast video from quote_recast_generation. Call only after the user approves the exact reference, replacements, workspace and estimated cost in chat or clicks the card's priced Generate button. Pass the displayed estimate as approved_credits. Soldy calculates the actual cost at submission. Each quote has a stable idempotency key; reusing it returns the existing task. After a lost response, retry only with the same still-valid approved quote. For chat submissions, report the returned receipt and end the turn. A changed configuration requires a new quote and approval.",
      inputSchema: {
        quote_id: z.uuid(),
        approved_credits: z.number().int().nonnegative(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      _meta: appAndModel,
    },
    async ({ quote_id, approved_credits }) => {
      const q = quotes.get(quote_id);
      if (!q) throw new Error("Quote unavailable. Request a new quote.");
      if (q.task) return result(q.task);
      if (q.submitting) throw new Error("Submission already in progress.");
      if (q.expires <= Date.now() || q.credits !== approved_credits)
        throw new Error("Quote expired or changed. Request a new quote.");
      q.submitting = true;
      try {
        if ((await client.getDefaultWorkspaceId()) !== q.workspace_id)
          throw new Error("Workspace changed. Request a new quote.");
        const response = await client.post(
          "/public/recast/tasks",
          {
            workspace_id: q.workspace_id,
            template_id: q.template_id,
            data: q.data,
          },
          // Keep the key formerly namespaced by the API for remote grants.
          {
            idempotencyKey: client.authorizedWorkspaceId ? `mcp:${q.id}` : q.id,
          },
        );
        if (response.code !== 0 && response.msg_code === "INSUFFICIENT_CREDITS")
          return insufficientCreditsResult(webUrl);
        q.task = data(response, accepted);
        return result(q.task);
      } finally {
        q.submitting = false;
      }
    },
  );
  server.registerTool(
    "get_recast_generation",
    {
      description:
        "Open the Recast result card for preview or download. The card updates its own progress. For a text status request use get_studio_generation_status.",
      inputSchema: { task_id: id },
      annotations: { readOnlyHint: true },
      _meta: {
        ...appAndModel,
        ...resultTemplate,
        ui: { ...appAndModel.ui, ...resultTemplate.ui },
      },
    },
    ({ task_id }) => readRecastGeneration(client, webUrl, task_id),
  );
}

export async function readRecastGeneration(
  client: SoldyAPIClient,
  webUrl: string,
  task_id: string,
) {
  const t = data(
    await client.get(`/public/recast/tasks/${task_id}`),
    z.object({
      id,
      status: z.string(),
      project_id: id,
      result_url: httpsUrl.optional(),
      cover_url: httpsUrl.optional(),
      current_stage: z.string(),
      error: z.string().optional(),
      failure_reason: z.string().optional(),
      reserved_credit_cost: z.number(),
      charged_cost: z.number(),
    }),
  );
  const details = {
    task_id: t.id,
    project_url: new URL(`/app/recast-studio/projects/${t.project_id}`, webUrl)
      .href,
    ...t,
  };
  const preview = generationResult(
    "video",
    {
      status: t.status,
      error: t.error || t.failure_reason,
      results: { video_url: t.result_url, thumbnail_url: t.cover_url },
    },
    JSON.stringify(details),
  );
  return {
    ...preview,
    structuredContent: {
      ...preview.structuredContent,
      ...details,
      status_tool: "get_recast_generation",
    },
  };
}
