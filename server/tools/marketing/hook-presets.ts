import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  acceptsHook,
  type HookTemplateRow,
  selectedDurationRange,
  summarizeHook,
} from "./hooks.js";
import { marketingInputs } from "./inputs.js";
import type { PlannedTemplate } from "./register.js";

const HOOKS_PER_PAGE = 10;

export function registerHookPresets(
  server: McpServer,
  catalog: () => Promise<{ items: PlannedTemplate[] } | { error: string }>,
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
        "Each call returns an interactive Hooks Studio picker in the conversation. Call once when the user wants to browse, reopen or choose among published ad openings. The picker shows up to ten video previews per page and handles pagination. The gallery remains unfiltered. Selecting a Hook opens the compatible Marketing template named on the card, carrying over existing materials and settings. Pass selected_template_id to prefer the current template when compatible. Use list_hook_presets for recommendations, lookups or compatibility checks. Browsing and selecting never starts generation or spends credits.",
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
      const [templates, library] = await Promise.all([
        catalog(),
        hooks(HOOKS_PER_PAGE, page),
      ]);
      if ("error" in templates) throw Error(templates.error);
      if ("error" in library) throw Error(library.error);
      const items = library.presets.map((hook) => {
        const compatible = templates.items.filter(
          (template) => template.module && acceptsHook(template, hook.id),
        );
        // Keep the user's compatible selection; otherwise show the default UGC
        // route explicitly on the card so clicking it selects that template too.
        const target =
          compatible.find(
            (template) =>
              template.marketing_template_id === selected_template_id,
          ) ||
          compatible.find((template) => template.module === "UGC") ||
          compatible[0];
        return {
          ...summarizeHook(hook),
          marketing_template: target
            ? {
                id: target.marketing_template_id,
                name: target.name,
                duration_range: selectedDurationRange(target, hook.id),
              }
            : null,
        };
      });
      const data = {
        view_id: randomUUID(),
        mode: "hook-presets",
        hooks: items,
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
                "Select a Hook and call open_marketing_studio with its marketing_template.id, Hook id/name and existing configuration. No generation has been submitted.",
            }),
          },
        ],
      };
    },
  );
}
