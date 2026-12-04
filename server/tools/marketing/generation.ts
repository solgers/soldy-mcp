import { createHash, randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { insufficientCreditsResult } from "../../api/errors.js";
import { seedanceShareUrl } from "../../ui/links.js";
import { appAndModel } from "../../ui/resources.js";
import { generationResult, resultTemplate } from "../../ui/results.js";
import { asset, media } from "../assets/materials.js";
import {
  MARKETING_MODELS,
  MODULE_ENUM_VALUES,
  RATIO_OPTIONS,
  RESOLUTION_OPTIONS,
} from "./choices.js";
import { selectedDurationRange } from "./hooks.js";
import type { PlannedTemplate } from "./register.js";

const input = z.object({
  marketing_template_id: z.string().min(1).max(160),
  products: z
    .array(asset.extend({ url: media }))
    .min(1)
    .max(1),
  presenters: z.array(asset.extend({ url: media })).max(1),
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
type Quote = {
  id: string;
  hash: string;
  credits: number;
  expires: number;
  workspace: string;
  body: Record<string, unknown>;
  settings: z.infer<typeof input>["settings"];
  state: "ready" | "submitting" | "unknown" | "submitted";
  task?: z.infer<typeof accepted>;
};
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
  if (!client.acceptsMarketingSubmission) return;
  const quotes = new Map<string, Quote>();
  async function estimate(settings: Quote["settings"]) {
    const model = MARKETING_MODELS.find(
      (candidate) => candidate.value === settings.model,
    );
    if (model && !model.resolutions.includes(settings.resolution.toLowerCase()))
      throw new Error(
        `${model.name} supports ${model.resolutions.join(", ")}.`,
      );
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
  server.registerTool(
    "quote_marketing_generation",
    {
      title: "Estimate ad credits",
      description:
        "Calculate credits for one Marketing Studio ad using a published template, one product, an optional required presenter, Hook and output settings. Returns an expiring quote_id bound to the exact configuration and workspace. Available to cards and Agent workflows. Check available credits before approval. Insufficient funds return the estimate and balance without a quote ID; do not submit. Show the quote before requesting approval; this does not create a task or charge credits.",
      inputSchema: { configuration: input },
      annotations: { readOnlyHint: true },
      _meta: appAndModel,
    },
    async ({ configuration: draft }) => {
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
      const body = {
        workspace_id: workspace,
        prompt: [draft.shot_plan, draft.user_request]
          .filter(Boolean)
          .join("\n"),
        module,
        marketing_template_id: draft.marketing_template_id,
        ...draft.settings,
        image_url: [
          ...draft.products.map((a) => ({
            url: a.url,
            ...(a.id ? { id: a.id } : {}),
            type: "product",
          })),
          ...draft.presenters.map((a) => ({
            url: a.url,
            ...(a.id ? { id: a.id } : {}),
            type: "avatar",
          })),
        ],
        ...(draft.hook
          ? {
              hook_id: draft.hook.id,
              hook_selection_source: "marketing_studio",
            }
          : {}),
      };
      const hash = createHash("sha256")
        .update(JSON.stringify({ workspace, body }))
        .digest("hex");
      for (const q of quotes.values()) {
        if (q.hash !== hash) continue;
        if (q.state === "submitted" && q.task)
          return result({ ...q.task, status: "already_submitted" });
        if (q.state === "unknown" || q.state === "submitting")
          throw new Error(
            "The previous submission is unresolved. Check task history before generating again.",
          );
      }
      for (const [key, q] of quotes)
        if (q.state === "ready" && q.expires <= Date.now()) quotes.delete(key);
      if (quotes.size >= 100)
        throw new Error("Too many active quotes in this connection");
      const credits = await estimate(draft.settings);
      const available = await client.availableCredits();
      if (credits > 0 && available < credits)
        return insufficientCreditsResult(webUrl, {
          credits,
          available_credits: available,
        });
      const quote: Quote = {
        id: randomUUID(),
        hash,
        body,
        settings: draft.settings,
        credits,
        workspace,
        expires: Date.now() + 120000,
        state: "ready",
      };
      quotes.set(quote.id, quote);
      return result({
        quote_id: quote.id,
        available_credits: available,
        credits,
        workspace_id: workspace,
        expires_at: new Date(quote.expires).toISOString(),
      });
    },
  );
  server.registerTool(
    "generate_marketing_video",
    {
      title: "Generate ad",
      description:
        "Create one paid Marketing Studio ad from quote_marketing_generation. Call only after the user approves the exact configuration, workspace and credit amount in chat or clicks the card's priced Generate button. Pass that approved amount as approved_credits. Reuses the same quote's accepted task; changed price/workspace requires a new quote and approval. Do not resubmit after an unknown outcome; check history first.",
      inputSchema: {
        quote_id: z.uuid(),
        approved_credits: z.number().int().nonnegative(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      _meta: appAndModel,
    },
    async ({ quote_id, approved_credits }) => {
      const q = quotes.get(quote_id);
      if (!q) throw new Error("Quote unavailable; refresh the estimate");
      if (q.task)
        return result({
          ...q.task,
          share_url: seedanceShareUrl(webUrl, q.task.task_id),
        });
      if (q.state !== "ready")
        throw new Error(
          "Submission is already pending or its outcome is unknown. Do not submit again.",
        );
      if (q.expires <= Date.now() || q.credits !== approved_credits)
        throw new Error("Quote expired or changed; refresh the estimate");
      // Sibling quote IDs for the same input are locked together across card instances.
      const related = [...quotes.values()].filter(
        (other) => other.hash === q.hash,
      );
      if (related.some((other) => other.state !== "ready"))
        throw new Error("This configuration was already submitted");
      related.forEach((other) => {
        other.state = "submitting";
      });
      let sent = false;
      try {
        if ((await client.getDefaultWorkspaceId()) !== q.workspace)
          throw new Error("Workspace changed; request a new quote");
        const current = await estimate(q.settings);
        if (current !== q.credits)
          return result({
            status: "price_changed",
            credits: current,
            submitted: false,
          });
        sent = true;
        const response = await client.post(
          "/public/project/seedance/generate",
          q.body,
        );
        if (response.code !== 0) {
          sent = false;
          if (response.msg_code === "INSUFFICIENT_CREDITS")
            return insufficientCreditsResult(webUrl);
          throw new Error(response.msg || "Generation declined");
        }
        const task = accepted.parse(response.data);
        related.forEach((other) => {
          other.task = task;
          other.state = "submitted";
        });
        return result({
          ...task,
          share_url: seedanceShareUrl(webUrl, task.task_id),
        });
      } finally {
        for (const other of related)
          if (!other.task) other.state = sent ? "unknown" : "ready";
      }
    },
  );
  server.registerTool(
    "get_marketing_generation",
    {
      title: "Ad generation status",
      description:
        "Read a Marketing Studio ad task by task_id, including status, input snapshot, credits, result media and share URL. Open this result card for preview or download. For a text status request use get_studio_generation_status.",
      inputSchema: { task_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) },
      annotations: { readOnlyHint: true },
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
  const value = generationResult(
    "video",
    {
      status: task.status,
      error: task.failure_reason || task.error,
      results: {
        ...task.result,
        video_url: task.result?.target_url ?? task.result?.video_url,
      },
    },
    task_id,
  );
  return {
    ...value,
    structuredContent: {
      ...task,
      ...value.structuredContent,
      status_tool: "get_marketing_generation",
      task_id,
      share_url: seedanceShareUrl(webUrl, task_id),
    },
  };
}
