import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  type ApiResponse,
  type SoldyAPIClient,
  SoldyHttpError,
} from "../../api/client.js";
import { insufficientCreditsResult } from "../../api/errors.js";
import { seedanceShareUrl } from "../../ui/links.js";
import { appAndModel, mediaOrigins } from "../../ui/resources.js";
import { generationResult, resultTemplate } from "../../ui/results.js";
import { media } from "../assets/materials.js";
import {
  MODULE_ENUM_VALUES,
  RATIO_OPTIONS,
  RESOLUTION_OPTIONS,
} from "./choices.js";
import { selectedDurationRange } from "./hooks.js";
import { marketingAsset } from "./inputs.js";
import { bindMarketingPrompt } from "./prompt.js";
import type { PlannedTemplate } from "./register.js";

const input = z.object({
  marketing_template_id: z.string().min(1).max(160),
  products: z
    .array(marketingAsset.extend({ url: media }))
    .min(1)
    .max(1),
  presenters: z.array(marketingAsset.extend({ url: media })).max(1),
  hook: z
    .object({ id: z.string().min(1).max(200), name: z.string() })
    .optional(),
  user_request: z.string().max(5000),
  shot_plan: z.string().max(5000),
  settings: z.object({
    // The API estimate validates current model support before any quote is issued.
    model: z.string().min(1).max(180),
    ratio: z.enum(RATIO_OPTIONS),
    resolution: z.enum(RESOLUTION_OPTIONS),
    duration: z.number().int().positive(),
  }),
});
const accepted = z.object({ task_id: z.string().min(1), status: z.string() });
const result = (value: Record<string, unknown>): CallToolResult => ({
  structuredContent: value,
  content: [{ type: "text", text: JSON.stringify(value) }],
});

export function registerMarketingGeneration(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
  catalog: () => Promise<{ items: PlannedTemplate[] } | { error: string }>,
) {
  async function estimate(settings: z.infer<typeof input>["settings"]) {
    const response = await client.post("/public/credits/video-estimate", {
      type: "marketing",
      model: settings.model,
      resolution: settings.resolution,
      duration: settings.duration,
      include_video_input: false,
    });
    if (response.code !== 0)
      throw new Error(response.msg || "Estimate unavailable");
    return z
      .object({ credits: z.number().int().nonnegative() })
      .parse(response.data).credits;
  }
  function references(
    slots: z.infer<typeof input>["products"],
    type: "product" | "avatar",
  ) {
    return slots.flatMap(({ id, url, additional_urls }) =>
      [url, ...(additional_urls ?? [])].map((source) => ({
        url: source,
        type,
        // A template-image ID identifies a sample, not a library material.
        ...(id && !id.startsWith("mktimg_") && !client.authorizedWorkspaceId
          ? { id }
          : {}),
      })),
    );
  }
  async function prepare(draft: z.infer<typeof input>) {
    const list = await catalog();
    if ("error" in list) throw new Error(list.error);
    const preset = list.items.find(
      (row) => row.marketing_template_id === draft.marketing_template_id,
    );
    if (!preset) throw new Error("Template is no longer published");
    const module = z.enum(MODULE_ENUM_VALUES).parse(preset.module);
    if (preset.requires_avatar && !draft.presenters.length)
      throw new Error("Add a presenter image");
    if (draft.hook && !preset.hook_capable)
      throw new Error("Template does not support a hook");
    // The API checks the exact hook allowlist before accepting the render.
    const range = selectedDurationRange(preset, draft.hook?.id);
    if (
      draft.settings.duration < range.minSeconds ||
      draft.settings.duration > range.maxSeconds
    )
      throw new Error("Duration is outside template limits");
    const workspace = await client.getDefaultWorkspaceId();
    const { shot_plan, user_request } = bindMarketingPrompt(
      draft,
      preset.example,
    );
    const body = {
      workspace_id: workspace,
      prompt: [shot_plan, user_request].filter(Boolean).join("\n"),
      module,
      marketing_template_id: draft.marketing_template_id,
      ...draft.settings,
      image_url: [
        ...references(draft.products, "product"),
        ...references(draft.presenters, "avatar"),
      ],
      ...(draft.hook
        ? {
            hook_id: draft.hook.id,
            hook_selection_source: "marketing_studio",
          }
        : {}),
    };
    return body;
  }
  server.registerTool(
    "get_marketing_quote",
    {
      title: "Estimate ad credits",
      description:
        "Calculate credits for one Marketing Studio ad using a published template, one product, an optional required presenter, Hook and output settings. Available to cards and Agent workflows. Check available credits before approval. Insufficient funds return the estimate and balance; do not submit. Show the quote before requesting approval; this does not create a task or charge credits.",
      inputSchema: { configuration: input },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: appAndModel,
    },
    async ({ configuration: draft }) => {
      const body = await prepare(draft);
      const credits = await estimate(draft.settings);
      const available = await client.availableCredits();
      if (credits > 0 && available < credits)
        return insufficientCreditsResult({
          credits,
          available_credits: available,
        });
      return result({
        credits,
        available_credits: available,
        workspace_id: body.workspace_id,
      });
    },
  );
  server.registerTool(
    "create_marketing_video",
    {
      title: "Generate ad",
      description:
        "Submit the approved Marketing Studio configuration once. A click on the priced button or explicit chat approval confirms the estimate. If the result is unknown, check task history before trying again.",
      inputSchema: { configuration: input },
      annotations: {
        readOnlyHint: false,
        openWorldHint: false,
        destructiveHint: true,
      },
      _meta: appAndModel,
    },
    async ({ configuration }) => {
      const body = await prepare(configuration);
      let response: ApiResponse;
      try {
        response = await client.post("/public/project/seedance/generate", body);
      } catch (error) {
        if (error instanceof SoldyHttpError && error.status === 403)
          return result({
            status: "permission_denied",
            submitted: false,
            message:
              "Soldy denied access to Marketing generation on this connection (403). No task was submitted.",
          });
        throw error;
      }
      if (response.code !== 0) {
        if (response.msg_code === "INSUFFICIENT_CREDITS")
          return insufficientCreditsResult();
        throw new Error(response.msg || "Generation declined");
      }
      const task = accepted.parse(response.data);
      return result({
        ...task,
        share_url: seedanceShareUrl(webUrl, task.task_id),
      });
    },
  );
  server.registerTool(
    "open_marketing_result",
    {
      title: "Ad generation status",
      description:
        "Read a Marketing Studio ad task by task_id, including status, input snapshot, credits, result media and share URL. Open this result card for progress, preview or download. For an explicit text-only request use get_studio_generation_status.",
      inputSchema: { task_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) },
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
    ({ task_id }) => readMarketingGeneration(client, webUrl, task_id),
  );
}

export async function readMarketingGeneration(
  client: SoldyAPIClient,
  webUrl: string,
  task_id: string,
) {
  const response = await client.get("/public/project/seedance/task", {
    task_id,
  });
  if (response.code !== 0)
    throw new Error(response.msg || "Could not read task");
  const task = z
    .object({
      status: z.string(),
      result: z.record(z.string(), z.unknown()).nullish(),
      failure_reason: z.string().optional(),
      prompt: z.string().optional(),
      module: z.string().optional(),
      model: z.string().optional(),
      ratio: z.string().optional(),
      resolution: z.string().optional(),
      duration: z.number().optional(),
      hook_id: z.string().optional(),
      charged_cost: z.number().optional(),
      credit_cost: z.number().nullish(),
      error: z.string().optional(),
    })
    .parse(response.data);
  const resolvedResult = { ...task.result };
  let mediaExpiresAt: string | undefined;
  let mediaVariant: string | undefined;
  if (task.status === "succeeded") {
    // Stored task URLs are public derivatives. Use the same entitlement resolver
    // as the website; never guess a private path or silently deliver a watermark.
    const resolved = new Map<
      string,
      Awaited<ReturnType<SoldyAPIClient["getGenerationDisplay"]>>
    >();
    async function resolveSource(source: unknown) {
      if (typeof source !== "string" || !URL.canParse(source)) return source;
      const url = new URL(source);
      if (url.username || url.password || !mediaOrigins.includes(url.origin))
        return source;
      const parts = decodeURIComponent(url.pathname).split("/").filter(Boolean);
      const pathParts =
        url.hostname === "storage.googleapis.com" ? parts.slice(1) : parts;
      if (pathParts.length !== 5 || pathParts[3] !== "generation-watermarked")
        return source;
      const objectPath = pathParts.join("/");
      const display =
        resolved.get(objectPath) ??
        (await client.getGenerationDisplay(task_id, objectPath));
      resolved.set(objectPath, display);
      if (
        display.expires_at &&
        (!mediaExpiresAt ||
          Date.parse(display.expires_at) < Date.parse(mediaExpiresAt))
      ) {
        mediaExpiresAt = display.expires_at;
      }
      mediaVariant ??= display.variant;
      return display.display_url;
    }
    for (const key of ["target_url", "video_url", "thumbnail_url"]) {
      const source = resolvedResult[key];
      if (Array.isArray(source)) {
        const urls = [];
        for (const item of source) urls.push(await resolveSource(item));
        resolvedResult[key] = urls;
      } else if (typeof source === "string") {
        resolvedResult[key] = await resolveSource(source);
      }
    }
  }
  const value = generationResult(
    "video",
    {
      status: task.status,
      error: task.failure_reason || task.error,
      results: {
        ...resolvedResult,
        video_url: resolvedResult.target_url ?? resolvedResult.video_url,
      },
    },
    task_id,
  );
  return {
    ...value,
    structuredContent: {
      ...task,
      result: resolvedResult,
      media_expires_at: mediaExpiresAt,
      media_variant: mediaVariant,
      ...value.structuredContent,
      status_tool: "open_marketing_result",
      task_id,
      share_url: seedanceShareUrl(webUrl, task_id),
    },
  };
}
