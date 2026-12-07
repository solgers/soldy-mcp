import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type HookTemplateRow, summarizeHook } from "./hooks.js";
import { marketingInputs } from "./inputs.js";

const HOOKS_PER_PAGE = 10;

export function registerHookPresets(
  server: McpServer,
  hooks: (
    size: number,
    page?: number,
  ) => Promise<
    { presets: HookTemplateRow[]; user: HookTemplateRow[] } | { error: string }
  >,
  webUrl: string,
) {
  const uri = "ui://soldy/marketing-studio.html";
  server.registerTool(
    "show_hook_presets",
    {
      title: "Hooks Studio · Ad hooks",
      description:
        "Each call returns an interactive Hooks Studio picker in the conversation. Call once when the user wants to browse, reopen or choose among published ad openings. The picker shows up to ten video previews per page and handles pagination. The gallery remains unfiltered. Pass selected_template_id when a Marketing template is already selected. Selecting a Hook keeps that template, materials and settings. With no selected template, the same card asks the user to choose one. Use list_hook_presets for recommendations, lookups or compatibility checks. Browsing and selecting never starts generation or spends credits.",
      inputSchema: {
        ...marketingInputs,
        selected_template_id: z.string().min(1).optional(),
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
    async ({ page, selected_template_id, ...configuration }) => {
      const library = await hooks(HOOKS_PER_PAGE, page);
      if ("error" in library) throw Error(library.error);
      const items = library.presets.map(summarizeHook);
      const data = {
        view_id: randomUUID(),
        mode: "hook-presets",
        hooks: items,
        configuration: {
          ...configuration,
          products: configuration.products ?? [],
          presenters: configuration.presenters ?? [],
          shot_plan: configuration.shot_plan ?? "",
        },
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
                "After a selection, carry the Hook and current configuration forward. With a selected_template_id, open that template with open_marketing_studio. Otherwise use show_marketing_presets for the user to choose.",
            }),
          },
        ],
      };
    },
  );
}
