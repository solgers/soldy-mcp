import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { marketingDraft } from "./draft.js";
import type { marketingPickerPage } from "./inputs.js";
import { marketingDurationPolicy, marketingInputs } from "./inputs.js";
import { readMarketingModels } from "./models.js";
import type { PlannedTemplate } from "./register.js";
import { MARKETING_STUDIO_URI } from "./view.js";

const GROUPS_PER_PAGE = 4;

export function groupMarketingTemplates(items: PlannedTemplate[]) {
  const groups = new Map<string, PlannedTemplate[]>();
  for (const item of items) {
    const group = groups.get(item.template_key) ?? [];
    group.push(item);
    groups.set(item.template_key, group);
  }
  return [...groups.values()].map((showcases) => ({
    ...showcases[0],
    showcases,
  }));
}

type PreparedDraft =
  | Omit<ReturnType<typeof marketingDraft>, "models" | "available_presenters">
  | { error: string }
  | null;

type Catalog = () => Promise<{ items: PlannedTemplate[] } | { error: string }>;

export async function marketingPickerData(
  client: SoldyAPIClient,
  catalog: Catalog,
  input: z.infer<typeof marketingPickerPage>,
) {
  // The gallery stays browsable if the model catalog is temporarily unavailable.
  // In that case a selection retries via the ordinary open tool.
  const [response, models] = await Promise.all([
    catalog(),
    readMarketingModels(client).catch(() => null),
  ]);
  if ("error" in response) throw Error(response.error);
  const groups = groupMarketingTemplates(response.items).filter(
    (group) =>
      input.category === "all" ||
      group.category?.toLowerCase() === input.category,
  );
  const end = input.page * GROUPS_PER_PAGE;
  const templates = groups.slice(end - GROUPS_PER_PAGE, end);
  const drafts = templates.flatMap((group) =>
    group.showcases.map((item): [string, PreparedDraft] => {
      if (!models) return [item.marketing_template_id, null];
      try {
        const {
          models: _models,
          available_presenters: _presenters,
          ...draft
        } = marketingDraft(item, input, models);
        return [item.marketing_template_id, draft];
      } catch (error) {
        return [
          item.marketing_template_id,
          {
            error:
              error instanceof Error ? error.message : "Template unavailable.",
          },
        ];
      }
    }),
  );
  return {
    templates,
    has_next: end < groups.length,
    drafts: Object.fromEntries(drafts),
    models,
  };
}

export function registerMarketingPresets(
  server: McpServer,
  client: SoldyAPIClient,
  catalog: Catalog,
  webUrl: string,
) {
  const uri = MARKETING_STUDIO_URI;
  server.registerTool(
    "open_marketing_presets",
    {
      title: "Marketing Studio · Ad templates",
      description: `Each call returns an interactive Marketing ad-template picker in the conversation. Call once only for an explicitly requested Marketing Studio workflow or a continuation of one. The picker initially shows up to ${GROUPS_PER_PAGE} template groups in catalog order, with every published showcase selectable inside its group. Browse categories and scroll for more in the same card. Selecting a template opens its Marketing creation panel with the existing product, presenter, Hook, requirements and settings. The gallery stays unfiltered, and Hook compatibility is checked after selection. Use get_marketing_templates for lookup, matching or workflow data. Use open_marketing_studio for an already selected template. Browsing and selecting never starts generation or spends credits.`,
      inputSchema: {
        ...marketingInputs,
        page: z.number().int().min(1).max(100).default(1),
        selected_template_id: z.string().min(1).optional(),
        duration_policy: marketingDurationPolicy
          .default("adjust")
          .describe(
            "Use required with settings.duration only if the user insists on that exact duration. The picker otherwise adjusts inherited durations to fit the selected template and Hook.",
          ),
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
        "openai/toolInvocation/invoking": "Opening Marketing presets",
        "openai/toolInvocation/invoked": "Opened Marketing presets",
      },
    },
    async ({
      page,
      selected_template_id,
      duration_policy,
      ...configuration
    }) => {
      const data = await marketingPickerData(client, catalog, {
        ...configuration,
        category: "all",
        page,
        duration_policy,
      });
      const { templates, has_next } = data;
      const studio_url = new URL("/app/video-ads", webUrl).href;
      return {
        structuredContent: {
          view_id: randomUUID(),
          mode: "marketing-presets",
          ...data,
          configuration,
          selected_template_id,
          duration_policy,
          page,
          studio_url,
        },
        content: [
          {
            type: "text",
            text: JSON.stringify({
              templates,
              page,
              duration_policy,
              has_next,
              studio_url,
              next_step:
                "After the user selects a template, call open_marketing_studio with the existing configuration and duration_policy. Review Hook compatibility in the creation panel.",
            }),
          },
        ],
      };
    },
  );
}
