import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../../api/client.js";
import { insufficientCreditsResult } from "../../api/errors.js";
import { appAndModel } from "../../ui/resources.js";
import {
  generationResult,
  mediaUrl,
  referenceImages,
  resultTemplate,
} from "../../ui/results.js";
import { sourceRatio } from "./catalog.js";
import { readRecastTrial, trialUnavailable } from "./free-trial.js";
import { RECAST_GALLERY_URI } from "./gallery.js";
import { fileInput, storeChatVideo, storeLocalVideo } from "./video-input.js";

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
        type: z.enum(["product", "avatar", "reference"]).default("reference"),
        url: httpsUrl,
        reference_key: z.string().trim().min(1).max(64).optional(),
      }),
    )
    .max(30)
    .optional(),
  user_input: z.string().trim().max(4000).optional(),
  ...outputSettings.partial().shape,
});
// Match the Studio editor: keep existing keys, number fresh selections in
// order, and don't reuse a dangling mention from a previously keyed selection.
function prepareRecastInputs(
  changes: z.infer<typeof edit> & {
    images: NonNullable<z.infer<typeof edit>["images"]>;
    user_input: string;
  },
) {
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
const accepted = z.object({ task_id: id, project_id: id, status: z.string() });
export function registerRecastGeneration(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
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
  server.registerTool(
    "upload_recast_video",
    {
      title: "Import Recast reference video",
      description:
        "Import the original video already supplied for Recast. Follow references/material.md for source selection. Pass exactly one source: file, an accessible HTTPS video in source_url, or (local stdio only) the actual attachment path in local_path. Never invent a URL or ask for the video twice. If the attachment is unreadable, explain why in chat. When ready, show_recast_studio with the returned template_id and the selected replacements. Never starts generation.",
      inputSchema: {
        file: fileInput.optional(),
        ...(client.supportsLocalFileUploads
          ? { local_path: z.string().trim().min(1).optional() }
          : {}),
        source_url: httpsUrl.optional(),
        caption: z.string().trim().max(200).optional(),
      },
      annotations: {
        readOnlyHint: false,
        openWorldHint: true,
        destructiveHint: false,
      },
      _meta: { "openai/fileParams": ["file"] },
    },
    async ({ source_url, local_path, file, caption }) => {
      if ([source_url, local_path, file].filter(Boolean).length !== 1)
        throw new Error(
          "Pass one actual attachment or HTTPS video. If inaccessible, attach a readable video or provide an accessible HTTPS video link.",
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
        "Read the processing state of a reference imported by upload_recast_video. When ready, pass the returned template_id and current edits to show_recast_studio. On failure, explain the returned reason in chat. Does not start video generation.",
      inputSchema: { reference_id: id },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: appAndModel,
    },
    async ({ reference_id }) =>
      referenceResult(
        await client.get(`/public/recast/references/${reference_id}`, scope),
        client.authorizedWorkspaceId,
      ),
  );
  async function resolveDraft(
    template_id: string,
    changes: z.infer<typeof edit>,
  ) {
    if (scope && !template_id.startsWith("rctpl_"))
      throw new Error("Select a published or imported Studio template.");
    const template = data(
      await client.get(`/public/recast/templates/${template_id}`),
      z.object({
        video_url: httpsUrl,
        poster_url: z.string().nullish(),
        name: z.string().optional(),
        source: z.string().optional(),
        width: z.number().nullish(),
        height: z.number().nullish(),
        ratio: z.string().nullish(),
        duration_ms: z.number().int().positive(),
        recreate_payload: z
          .object({
            model: z.string().nullish(),
            resolution: z.string().nullish(),
            ratio: z.string().nullish(),
            keep_original_bgm: z.boolean().nullish(),
            prompt: z.string().nullish(),
            images: edit.shape.images.nullish(),
          })
          .nullish(),
      }),
    );
    const recipe = template.recreate_payload;
    const settings = outputSettings.parse({
      model: changes.model ?? (recipe?.model || "doubao-seedance-2-5-260628"),
      resolution: changes.resolution ?? (recipe?.resolution || "720p"),
      ratio:
        changes.ratio ??
        sourceRatio({ ...template, ratio: template.ratio || recipe?.ratio }),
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
    let restriction: string | undefined;
    if (
      template.source === "user" &&
      template.width &&
      template.height &&
      template.width * template.height < 409600
    )
      restriction = `The original is ${template.width} × ${template.height}. Choose a video with at least 409,600 pixels.`;
    else if (
      template.duration_ms < 4000 ||
      template.duration_ms > maxSeconds * 1000 + tailMs
    )
      restriction = `Reference is ${template.duration_ms / 1000}s. ${settings.model} accepts reference clips from 4s to ${(maxSeconds * 1000 + tailMs) / 1000}s. Keep the original and ask before trimming or switching models.`;
    const duration = Math.min(
      maxSeconds,
      Math.ceil(template.duration_ms / 1000),
    );
    const configuration = prepareRecastInputs({
      ...changes,
      images: changes.images ?? recipe?.images ?? [],
      user_input: changes.user_input ?? recipe?.prompt ?? "",
    });
    return {
      template,
      restriction,
      settings,
      duration,
      configuration,
      data: { ...configuration.inputs, ...settings, duration },
    };
  }
  async function prepare(template_id: string, changes: z.infer<typeof edit>) {
    const draft = await resolveDraft(template_id, changes);
    if (
      draft.settings.model.toLowerCase() === "kling-4-edit" &&
      draft.settings.resolution === "480p"
    )
      throw new Error(
        "Kling 4 Edit supports 720p or 1080p. Confirm a supported resolution before quoting again.",
      );
    if (draft.restriction) throw new Error(draft.restriction);
    return draft;
  }
  server.registerTool(
    "show_recast_studio",
    {
      title: "Recast Studio",
      description:
        "Open the editable Recast draft for the confirmed original video. Use its ready template_id. Omit images and user_input to inherit that exact showcase's replacement images and prompt. Pass only explicit user replacements or an edited draft; [] and an empty string deliberately clear the corresponding field. Never invent replacement instructions. This does not submit a render.",
      inputSchema: {
        template_id: id,
        ...edit.shape,
        use_free_trial: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: RECAST_GALLERY_URI },
        "openai/outputTemplate": RECAST_GALLERY_URI,
      },
    },
    async ({ template_id, use_free_trial, ...changes }) => {
      const { template, settings, configuration, restriction } =
        await resolveDraft(template_id, changes);
      return result({
        mode: "draft",
        free_trial: await readRecastTrial(client),
        original: {
          template_id,
          name: template.name || "Original video",
          reference: template.video_url,
          ...(template.poster_url
            ? { referencePoster: template.poster_url }
            : {}),
          durationMs: template.duration_ms,
          ...(restriction ? { restriction } : {}),
          recipe: {
            ...(use_free_trial ? { use_free_trial: true } : {}),
            ...settings,
            images: configuration.inputs.images,
            prompt: configuration.inputs.user_input,
          },
        },
        can_upload: client.acceptsMaterialUpload,
        can_browse_materials: true,
        can_generate: true,
      });
    },
  );
  server.registerTool(
    "get_recast_quote",
    {
      description:
        "Quote one real Studio render. Use the selected original Studio template ID, approved assets and instructions. For a price check, only template_id is required. A prompt or selected image is needed to generate. Fresh images are numbered in selection order. Preserve existing reference_key values. If a referenced image is missing, return the estimate. Supply the missing input and quote again before generation. Published recipe images may be reused when requested. Omit settings the user left open to use template and Studio defaults. Validate explicit settings through Studio pricing. Check available credits before approval. Insufficient funds return the estimate and balance; do not submit. Show the workspace, inputs and estimated credits. When free_trial.available is true, tell the user how many free generations remain and offer the free option. Set use_free_trial only for their selected billing method. Soldy calculates the actual cost when it accepts the task.",
      inputSchema: {
        template_id: id,
        ...edit.shape,
        use_free_trial: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: {
        ui: { visibility: ["app", "model"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ template_id, use_free_trial, ...changes }) => {
      const {
        template,
        settings,
        duration,
        configuration,
        data: taskData,
      } = await prepare(template_id, changes);
      const free_trial = await readRecastTrial(client);
      if (use_free_trial) {
        if (!free_trial?.available)
          return result({
            status: "free_trial_unavailable",
            submitted: false,
            free_trial,
            message: free_trial
              ? trialUnavailable
              : "Could not verify free generations. No generation was submitted. Retry the estimate.",
          });
        if (settings.resolution === "1080p")
          throw new Error(
            "Free generation supports up to 720p. Confirm the resolution before continuing.",
          );
      }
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
      if (use_free_trial) {
        return result({
          credits: 0,
          use_free_trial: true,
          free_trial,
          template_id,
          ...(configuration.missing
            ? {
                status: "estimate_only",
                submitted: false,
                missing_input: configuration.missing,
              }
            : {
                workspace_id: await client.getDefaultWorkspaceId(),
                reference: template.video_url,
                settings: taskData,
              }),
        });
      }
      const available = await client.availableCredits();
      if (credits > 0 && available < credits) {
        const insufficient = insufficientCreditsResult({
          credits,
          available_credits: available,
        });
        if (free_trial)
          insufficient.structuredContent = {
            ...insufficient.structuredContent,
            free_trial,
          };
        if (free_trial?.available)
          insufficient.content.push({
            type: "text",
            text: `Free Recast generations available: ${free_trial.remaining}. Offer this option before continuing.`,
          });
        return insufficient;
      }
      if (configuration.missing) {
        return result({
          free_trial,
          status: "estimate_only",
          submitted: false,
          credits,
          available_credits: available,
          missing_input: configuration.missing,
          template_id,
        });
      }
      return result({
        credits,
        free_trial,
        available_credits: available,
        workspace_id: await client.getDefaultWorkspaceId(),
        template_id,
        reference: template.video_url,
        settings: taskData,
      });
    },
  );
  server.registerTool(
    "create_recast_video",
    {
      title: "Generate Recast video",
      description:
        "Submit the approved Recast configuration once. Use the same request_id when retrying the same submission. A click on the priced button or explicit chat approval confirms the estimate.",
      inputSchema: {
        template_id: id,
        ...edit.shape,
        use_free_trial: z.boolean().optional(),
        request_id: z.uuid().optional(),
      },
      annotations: {
        readOnlyHint: false,
        openWorldHint: false,
        destructiveHint: true,
      },
      _meta: appAndModel,
    },
    async ({ template_id, request_id, use_free_trial, ...changes }) => {
      const draft = await prepare(template_id, changes);
      if (draft.configuration.missing)
        throw new Error(draft.configuration.missing);
      if (use_free_trial && draft.settings.resolution === "1080p")
        throw new Error("Free generation supports up to 720p.");
      const response = await client.post(
        "/public/recast/tasks",
        {
          workspace_id: await client.getDefaultWorkspaceId(),
          template_id,
          data: draft.data,
          ...(use_free_trial ? { use_free_trial: true } : {}),
        },
        request_id
          ? {
              idempotencyKey: client.authorizedWorkspaceId
                ? `mcp:${request_id}`
                : request_id,
            }
          : undefined,
      );
      if (
        response.code !== 0 &&
        response.msg_code === "RECAST_FREE_TRIAL_UNAVAILABLE"
      )
        return result({
          status: "free_trial_unavailable",
          submitted: false,
          message: trialUnavailable,
        });
      if (response.code !== 0 && response.msg_code === "INSUFFICIENT_CREDITS")
        return insufficientCreditsResult();
      const { task_id, ...receipt } = data(response, accepted);
      return result({ ...receipt, job_id: task_id });
    },
  );
  server.registerTool(
    "show_recast_result",
    {
      description:
        "Open the Recast result card for progress, preview or download. The card updates its own progress. For an explicit text-only request use get_studio_generation_status.",
      inputSchema: { job_id: id },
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
    ({ job_id }) => readRecastGeneration(client, webUrl, job_id),
  );
}

// Take display settings from the submitted edit, never the provider rewrite.
const recastSnapshot = z.object({
  model: z.string().optional(),
  mode: z.string().optional(),
  ratio: z.string().optional(),
  resolution: z.string().optional(),
  duration: z.number().optional(),
  keep_original_bgm: z.boolean().optional(),
  user_input: z.string().optional(),
  images: z
    .array(
      z.object({
        thumbnail_url: z.string().nullish(),
        url: z.string().optional(),
      }),
    )
    .optional(),
});

export async function readRecastGeneration(
  client: SoldyAPIClient,
  webUrl: string,
  task_id: string,
) {
  const {
    id: job_id,
    template,
    user_request,
    ...t
  } = data(
    await client.get(`/public/recast/tasks/${task_id}`),
    z.object({
      id,
      status: z.string(),
      project_id: id,
      result_url: httpsUrl.transform(mediaUrl).optional(),
      cover_url: httpsUrl.transform(mediaUrl).optional(),
      current_stage: z.string(),
      template: z.object({ name: z.string() }).nullish().catch(undefined),
      user_request: recastSnapshot.nullish().catch(undefined),
      created_at: z
        .number()
        .int()
        .positive()
        .max(8640000000000)
        .transform((seconds) => new Date(seconds * 1000).toISOString())
        .optional()
        .catch(undefined),
      credit_refunded: z.boolean().optional(),
      error: z.string().optional(),
      failure_reason: z.string().optional(),
      reserved_credit_cost: z.number(),
      charged_cost: z.number(),
    }),
  );
  const { images, user_input, ...settings } = user_request ?? {};
  const references = referenceImages(
    images?.map((image) => image.thumbnail_url || image.url) ?? [],
  );
  const details = {
    ...settings,
    prompt: user_input,
    template_name: template?.name,
    ...(references.length && { references }),
    job_id,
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
      status_tool: "show_recast_result",
    },
  };
}
