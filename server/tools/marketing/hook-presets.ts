import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type HookTemplateRow, summarizeHook } from "./hooks.js";
import { marketingInputs } from "./inputs.js";
import { MARKETING_STUDIO_URI } from "./view.js";

const HOOKS_PER_PAGE = 10;
// Matches the website Hooks Studio taxonomy and public API category filter.
const categories = [
  { id: "recommended", name: "Recommended" },
  { id: "whats_new", name: "New" },
  { id: "high_interruption", name: "Creator's Angle" },
  { id: "trust_building", name: "Unexpected Moments" },
  { id: "tutorial", name: "Visual Tricks" },
  { id: "ugc_natural", name: "Spectacle Openings" },
];

export function registerHookPresets(
  server: McpServer,
  hooks: (
    size: number,
    page?: number,
    category?: string,
  ) => Promise<
    { presets: HookTemplateRow[]; user: HookTemplateRow[] } | { error: string }
  >,
  webUrl: string,
) {
  const uri = MARKETING_STUDIO_URI;
  server.registerTool(
    "open_hook_presets",
    {
      title: "Hooks Studio · Ad hooks",
      description:
        "Each call returns an interactive Hooks Studio picker in the conversation. Call once only for an explicitly requested Hooks Studio workflow or a continuation of one. The picker shows up to ten video previews per page and handles pagination. Uses the same category tabs as the website; defaults to Recommended. Pass selected_template_id when a Marketing template is already selected. Selecting a Hook keeps that template, materials and settings. With no selected template, the same card asks the user to choose one. Use get_hook_presets for recommendations, lookups or compatibility checks. Browsing and selecting never starts generation or spends credits.",
      inputSchema: {
        ...marketingInputs,
        selected_template_id: z.string().min(1).optional(),
        category: z
          .enum([
            "recommended",
            "whats_new",
            "high_interruption",
            "trust_building",
            "tutorial",
            "ugc_natural",
          ])
          .default("recommended"),
        page: z.number().int().min(1).max(100).default(1),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: uri },
        "openai/outputTemplate": uri,
        "openai/widgetAccessible": true,
      },
    },
    async ({ page, category, selected_template_id, ...configuration }) => {
      const library = await hooks(HOOKS_PER_PAGE, page, category);
      if ("error" in library) throw Error(library.error);
      const items = library.presets.map(summarizeHook);
      const data = {
        view_id: randomUUID(),
        mode: "hook-presets",
        hooks: items,
        category,
        categories,
        configuration,
        selected_template_id,
        page,
        has_next: items.length === HOOKS_PER_PAGE && page < 100,
        studio_url: new URL("/app/hooks-studio", webUrl).href,
      };
      return {
        structuredContent: data,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ...data,
              next_step:
                "After a selection, carry the Hook and current configuration forward. With a selected_template_id, open that template with open_marketing_studio. Otherwise use open_marketing_presets for the user to choose.",
            }),
          },
        ],
      };
    },
  );
}
