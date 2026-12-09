import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { createViewReader, mediaOrigins } from "../../ui/resources.js";
import { PARAM_DEFAULTS, RATIO_OPTIONS } from "./choices.js";
import { acceptsHook, selectedDurationRange } from "./hooks.js";
import { marketingDurationPolicy, marketingInputs } from "./inputs.js";
import { readMarketingModels } from "./models.js";
import { marketingTemplatePrompt } from "./prompt.js";
import type { PlannedTemplate } from "./register.js";
import { renderMarketingStudio } from "./view.js";

const uri = "ui://soldy/marketing-studio.html";
export function registerMarketingStudio(
  server: McpServer,
  client: SoldyAPIClient,
  catalog: () => Promise<{ items: PlannedTemplate[] } | { error: string }>,
  webUrl: string,
) {
  const mimeType = "text/html;profile=mcp-app";
  const readHtml = createViewReader(() =>
    renderMarketingStudio(process.env.SOLDY_MCP_TRACE_NAVIGATION === "1"),
  );
  const resource = async (requested: URL) => ({
    contents: [
      {
        uri: requested.href,
        mimeType,
        text: readHtml(),
        _meta: {
          ui: {
            domain: new URL(webUrl).origin,
            prefersBorder: true,
            csp: {
              resourceDomains: mediaOrigins,
              connectDomains: mediaOrigins,
            },
          },
          "openai/widgetCSP": {
            resource_domains: mediaOrigins,
            connect_domains: mediaOrigins,
            redirect_domains: [new URL(webUrl).origin, ...mediaOrigins],
          },
        },
      },
    ],
  });
  server.registerResource("marketing-studio", uri, { mimeType }, resource);
  // Existing chat messages retain this URI after their connection reloads.
  server.registerResource(
    "marketing-draft-compat",
    "ui://soldy/marketing-draft.html",
    { mimeType },
    resource,
  );
  const cardMeta = {
    ui: { resourceUri: uri },
    "openai/outputTemplate": uri,
    "openai/widgetAccessible": true,
  };
  server.registerTool(
    "open_marketing_studio",
    {
      title: "Marketing Studio · Product ad",
      description:
        "Open the inline editable Marketing Studio materials card once the user has selected a published ad template or there is a clear recommended template. Reuse the actual assets and roles from conversation and explicit settings. Default to the selected template prompt with its material references rebound to the selected assets. Do not invent a shot plan. Pass shot_plan only for an existing edited draft or a prompt explicitly requested by the user. A missing presenter is an editable slot. Browsing, brainstorming only, and unclear goals stay at their current step. Opens a creation card without creating a render or charging credits.",
      inputSchema: {
        marketing_template_id: z.string().min(1).max(160),
        ...marketingInputs,
        // Earlier cards send this flag when switching presets.
        inherit_hook: z
          .boolean()
          .optional()
          .describe(
            "Legacy flag. A selected Hook is always retained when editing a template.",
          ),
        duration_policy: marketingDurationPolicy
          .optional()
          .describe(
            "Use adjust when switching templates with a flexible inherited duration. Use required for an exact user requirement, including when reopening the template picker. A supplied duration is checked strictly when omitted.",
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      _meta: cardMeta,
    },
    async (input) => {
      const [list, models] = await Promise.all([
        catalog(),
        readMarketingModels(client),
      ]);
      if ("error" in list) throw new Error(list.error);
      const preset = list.items.find(
        (row) => row.marketing_template_id === input.marketing_template_id,
      );
      if (!preset?.module)
        throw new Error(
          "Selected published Marketing template is unavailable. Refresh the catalog.",
        );
      const hook = input.hook;
      const hookMismatch = Boolean(hook && !acceptsHook(preset, hook.id));
      const range = hookMismatch
        ? (preset.duration_range_with_hook ?? preset.duration_range)
        : selectedDurationRange(preset, hook?.id);
      const defaults = preset.defaults;
      const requested = input.settings?.model;
      const presetModel = models.find(
        (m) => m.value === defaults?.model || m.id === defaults?.model,
      );
      const model = requested
        ? models.find((m) => m.id === requested || m.value === requested)
        : (presetModel ?? models[0]);
      if (!model)
        throw Error(
          "The selected Marketing model is unavailable on this connection.",
        );
      const preferredResolution = (
        input.settings?.resolution ??
        defaults?.resolution ??
        PARAM_DEFAULTS.resolution
      ).toLowerCase();
      if (
        input.settings?.resolution &&
        !model.resolutions.includes(preferredResolution)
      )
        throw Error(`${model.name} supports ${model.resolutions.join(", ")}.`);
      const resolution = model.resolutions.includes(preferredResolution)
        ? preferredResolution
        : model.resolutions[0];
      const minDuration = Math.ceil(range.minSeconds);
      const maxDuration = Math.floor(range.maxSeconds);
      if (minDuration > maxDuration)
        throw new Error("The selected template has no valid duration.");
      const requestedDuration = input.settings?.duration;
      const duration = Math.min(
        maxDuration,
        Math.max(
          minDuration,
          requestedDuration ?? defaults?.duration ?? PARAM_DEFAULTS.duration,
        ),
      );
      const durationAdjustment =
        requestedDuration !== undefined && requestedDuration !== duration
          ? { requested_seconds: requestedDuration, adjusted_seconds: duration }
          : undefined;
      if (durationAdjustment && input.duration_policy !== "adjust")
        throw new Error(
          `The requested duration of ${durationAdjustment.requested_seconds} seconds is outside the ${minDuration}–${maxDuration} seconds supported by ${preset.name} with the current selection. Choose another template or change the requested duration.`,
        );
      const products = input.products ?? preset.example?.products ?? [];
      const presenters = input.presenters ?? preset.example?.presenters ?? [];
      const configuration = {
        marketing_template_id: preset.marketing_template_id,
        module: preset.module,
        template_name: preset.name,
        products,
        presenters,
        ...(hook ? { hook } : {}),
        user_request: input.user_request,
        shot_plan:
          input.shot_plan ??
          marketingTemplatePrompt(preset.example, products, presenters),
        settings: {
          model: model.value,
          ratio:
            input.settings?.ratio ?? defaults?.ratio ?? PARAM_DEFAULTS.ratio,
          resolution,
          duration,
        },
      };
      return {
        structuredContent: {
          view_id: randomUUID(),
          mode: "marketing",
          can_upload: client.acceptsMaterialUpload,
          can_browse_materials: true,
          can_generate: true,
          configuration,
          inherited_fields: [
            ...(input.products === undefined ? ["products"] : []),
            ...(input.presenters === undefined ? ["presenters"] : []),
            ...(input.shot_plan === undefined ? ["shot_plan"] : []),
            ...["model", "ratio", "resolution", "duration"]
              .filter((key) => !Object.keys(input.settings ?? {}).includes(key))
              .map((key) => `settings.${key}`),
          ],
          hook_preset_mismatch: hookMismatch,
          duration_policy: input.duration_policy,
          duration_adjustment: durationAdjustment,
          requires_avatar: preset.requires_avatar,
          hook_capable: preset.hook_capable,
          can_browse_hooks: true,
          duration_range_without_hook: preset.duration_range,
          preview_url: preset.preview_url,
          poster_url: preset.poster_url,
          duration_range: range,
          ratios: RATIO_OPTIONS,
          resolutions: model.resolutions,
          models,
          available_presenters: input.available_presenters,
        },
        content: [
          {
            type: "text",
            text: JSON.stringify({
              configuration,
              hook_preset_mismatch: hookMismatch,
              duration_adjustment: durationAdjustment,
              requires_avatar: preset.requires_avatar,
              preview: preset.preview_url,
              status: "editable_configuration",
            }),
          },
        ],
      };
    },
  );
}
