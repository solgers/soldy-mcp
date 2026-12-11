import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { createViewReader, mediaOrigins } from "../../ui/resources.js";
import { marketingDraft } from "./draft.js";
import {
  marketingAsset,
  marketingDurationPolicy,
  marketingInputs,
} from "./inputs.js";
import { readMarketingModels } from "./models.js";
import type { PlannedTemplate } from "./register.js";
import { MARKETING_STUDIO_URI, renderMarketingStudio } from "./view.js";

const uri = MARKETING_STUDIO_URI;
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
        replacement_presenter: marketingAsset
          .extend({
            name: marketingAsset.shape.name.default("Avatar"),
            url: z.url({ protocol: /^https$/ }),
          })
          .optional()
          .describe(
            "When changing the presenter in an existing draft, pass the saved Avatar reference from create_avatar or get_avatars here together with the complete previous configuration (including its old presenters, product and edited text). Updates the Avatar slot and prompt mentions atomically.",
          ),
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
      const view = marketingDraft(
        preset,
        input,
        models,
        client.acceptsMaterialUpload,
        input.replacement_presenter,
      );
      return {
        structuredContent: view,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              configuration: view.configuration,
              hook_preset_mismatch: view.hook_preset_mismatch,
              duration_adjustment: view.duration_adjustment,
              requires_avatar: view.requires_avatar,
              preview: view.preview_url,
              status: "editable_configuration",
            }),
          },
        ],
      };
    },
  );
}
