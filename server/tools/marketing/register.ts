import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../../api/client.js";
import { formatApiError } from "../../api/errors.js";
import { DEFAULT_WEB_URL, seedanceShareUrl } from "../../ui/links.js";
import { appAndModel } from "../../ui/resources.js";
import {
  DIRECT_VIDEO_AD_TEMPLATE,
  type DurationRange,
  isHookCapableModule,
  LEGACY_VIDEO_AD_TEMPLATES,
  templateDurationRange,
  VIDEO_AD_TEMPLATES,
} from "./choices.js";
import { registerMarketingGeneration } from "./generation.js";
import { registerHookPresets } from "./hook-presets.js";
import {
  acceptsHook,
  type HookTemplateRow,
  hookRules,
  selectedDurationRange,
  summarizeHook,
} from "./hooks.js";
import { marketingPickerPage } from "./inputs.js";
import { marketingPickerData, registerMarketingPresets } from "./presets.js";
import { registerMarketingStudio } from "./studio.js";

// ---------------------------------------------------------------------------
// Video Ads / Marketing Studio shared schemas + option catalog.
//
// The module catalog, parameter enums, and the user-confirmation gate live in
// ./video-ad-choices.ts. Backend source of truth is services/api:
// `_SeedanceGenerateVideoReq` + `seedanceAllowedModules` in
//   internal/transport/rest/project/seedance_direct.go
// and the published template rows behind GET /public/marketing/templates,
// which `get_marketing_templates` reads live — the web composer
// (services/web/lib/generator/marketing-studio-template-mapper.ts) builds its
// preset wall from exactly the same rows.
// ---------------------------------------------------------------------------

// --- Live catalog shapes (subset of the API response we actually use) ------

export interface MarketingTemplateRow {
  id: string;
  template_key: string;
  template_name?: string;
  icon_url?: string;
  template_description?: string;
  category?: string;
  video_order?: number;
  display_order?: number;
  preview_video_url?: string;
  video_url?: string;
  poster_url?: string;
  recreate_payload?: {
    module?: string;
    prompt?: string;
    image_url?: unknown;
    model?: string;
    ratio?: string;
    duration?: number;
    resolution?: string;
  };
  hook_config?: unknown;
}

export interface PlannedTemplate {
  marketing_template_id: string;
  template_key: string;
  name: string;
  icon_url?: string;
  description: string;
  category?: string;
  module?: string;
  requires_avatar: boolean;
  hook_capable: boolean;
  hook_policy: string;
  hook_rules: Array<{
    hook_id: string;
    min_seconds: number;
    max_seconds: number;
  }>;
  duration_range: DurationRange;
  duration_range_with_hook: DurationRange | null;
  example?: ReturnType<typeof templateExample>;
  defaults?: {
    model?: string;
    ratio?: string;
    duration?: number;
    resolution?: string;
  };
  preview_url?: string;
  poster_url?: string;
}

const templateRef = z.object({
  id: z.string().trim().min(1),
  type: z.enum(["product", "avatar"]),
  url: z.url({ protocol: /^https$/ }),
  thumbnail_url: z.string().nullish(),
});

// The website's template wall groups role-tagged references into two slots.
function templateExample(
  recipe: NonNullable<MarketingTemplateRow["recreate_payload"]>,
) {
  const images = (
    Array.isArray(recipe.image_url) ? recipe.image_url : []
  ).flatMap((entry: unknown) => {
    const parsed = templateRef.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  function slot(role: "product" | "avatar", name: string) {
    const [image, ...otherViews] = images.filter((item) => item.type === role);
    if (!image) return [];
    return [
      {
        id: image.id,
        name,
        url: image.url,
        ...(otherViews.length
          ? { additional_urls: otherViews.map((view) => view.url) }
          : {}),
        ...(image.thumbnail_url?.startsWith("https://")
          ? { thumbnail_url: image.thumbnail_url }
          : {}),
      },
    ];
  }
  return {
    products: slot("product", "Product"),
    presenters: slot("avatar", "Avatar"),
    shot_plan: recipe.prompt?.trim() || "",
  };
}

function hookPolicyMode(hookConfig: unknown): string {
  if (!hookConfig || typeof hookConfig !== "object") return "inherit";
  const mode = "mode" in hookConfig ? hookConfig.mode : undefined;
  return typeof mode === "string" && mode.trim() ? mode.trim() : "inherit";
}

function staticTemplateFor(module: string | undefined) {
  const trimmed = module?.trim();
  if (!trimmed) return undefined;
  return [
    ...VIDEO_AD_TEMPLATES,
    ...LEGACY_VIDEO_AD_TEMPLATES,
    DIRECT_VIDEO_AD_TEMPLATE,
  ].find((t) => t.value === trimmed);
}

/** Keep every published showcase: each row owns a distinct recipe. */
export function toPlannedTemplates(
  rows: MarketingTemplateRow[],
): PlannedTemplate[] {
  const ordered = rows
    .filter((row) => row.template_key?.trim())
    .sort(
      (a, b) =>
        (a.display_order ?? 0) - (b.display_order ?? 0) ||
        a.template_key.localeCompare(b.template_key) ||
        (a.video_order ?? 0) - (b.video_order ?? 0),
    );

  const planned: PlannedTemplate[] = [];
  for (const row of ordered) {
    const module = row.recreate_payload?.module?.trim();
    const meta = staticTemplateFor(module);
    const hookMode = hookPolicyMode(row.hook_config);
    const hookCapable = hookMode !== "disabled" && isHookCapableModule(module);
    planned.push({
      marketing_template_id: row.id,
      template_key: row.template_key,
      icon_url: row.icon_url,
      name: row.template_name?.trim() || meta?.name || row.template_key,
      description: row.template_description?.trim() || meta?.description || "",
      category: row.category,
      module,
      requires_avatar: meta?.requiresAvatar ?? false,
      hook_capable: hookCapable,
      hook_policy: hookMode,
      hook_rules: hookRules(row.hook_config),
      duration_range: templateDurationRange(row.hook_config, false),
      duration_range_with_hook: hookCapable
        ? templateDurationRange(row.hook_config, true)
        : null,
      example: row.recreate_payload
        ? templateExample(row.recreate_payload)
        : undefined,
      defaults: row.recreate_payload
        ? {
            model: row.recreate_payload.model,
            ratio: row.recreate_payload.ratio,
            duration: row.recreate_payload.duration,
            resolution: row.recreate_payload.resolution,
          }
        : undefined,
      poster_url: row.poster_url?.trim() || undefined,
      preview_url:
        row.preview_video_url?.trim() ||
        row.video_url?.trim() ||
        row.poster_url?.trim() ||
        undefined,
    });
  }
  return planned;
}

export function registerMarketingTools(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl = DEFAULT_WEB_URL,
) {
  /** Published Marketing Studio templates (the web preset wall's own source). */
  async function fetchPublishedTemplates(): Promise<
    { items: PlannedTemplate[] } | { error: string }
  > {
    try {
      const rows: MarketingTemplateRow[] = [];
      for (let page = 1; ; page++) {
        const resp = await client.get<MarketingTemplateRow[]>(
          "/public/marketing/templates",
          { page: String(page), page_size: "100" },
        );
        if (resp.code !== 0) return { error: formatApiError(resp) };
        rows.push(...(resp.data ?? []));
        if (page >= (resp.page?.total_page ?? 1)) break;
      }
      return { items: toPlannedTemplates(rows) };
    } catch (e: unknown) {
      return { error: String(e) };
    }
  }

  async function fetchUserHooks(
    page: number,
    pageSize: number,
  ): Promise<ApiResponse<HookTemplateRow[]>> {
    // The user's private Hooks do not belong to a single workspace.
    if (client.authorizedWorkspaceId) return { code: 0, msg: "", data: [] };
    return client
      .get<HookTemplateRow[]>("/public/hook-templates/user/list", {
        page: String(page),
        page_size: String(pageSize),
      })
      .catch(() => ({ code: -1, msg: "", data: [] }));
  }

  /** Hooks Studio opening-hook library (presets + the user's own hooks). */
  async function fetchHooks(
    pageSize: number,
    page = 1,
    category?: string,
  ): Promise<
    { presets: HookTemplateRow[]; user: HookTemplateRow[] } | { error: string }
  > {
    try {
      const [presets, user] = await Promise.all([
        client.get<HookTemplateRow[]>("/public/hook-templates/presets", {
          page: String(page),
          page_size: String(pageSize),
          ...(category ? { category } : {}),
        }),
        fetchUserHooks(page, pageSize),
      ]);
      if (presets.code !== 0) return { error: formatApiError(presets) };
      return {
        presets: presets.data ?? [],
        user: user.code === 0 ? (user.data ?? []) : [],
      };
    } catch (e: unknown) {
      return { error: String(e) };
    }
  }

  server.registerTool(
    "get_marketing_templates",
    {
      title: "Marketing templates",
      description:
        "Read published Marketing Studio ad templates, preview URLs, required product/presenter assets, compatible Hook rules and default settings. Returns data for planning and workflow orchestration. Use open_marketing_presets when the user wants an interactive template picker. Does not submit generation.",
      inputSchema: {
        picker_page: marketingPickerPage
          .optional()
          .describe("For picker pagination only. Omit for a catalog lookup."),
      },
      _meta: appAndModel,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
    },
    async ({ picker_page }) => {
      if (picker_page) {
        const data = await marketingPickerData(
          client,
          fetchPublishedTemplates,
          picker_page,
        );
        return {
          structuredContent: data,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                page: picker_page.page,
                has_next: data.has_next,
              }),
            },
          ],
        };
      }
      const catalog = await fetchPublishedTemplates();
      if ("error" in catalog) throw new Error(catalog.error);
      return {
        structuredContent: catalog,
        content: [{ type: "text", text: JSON.stringify(catalog) }],
      };
    },
  );

  registerMarketingStudio(server, client, fetchPublishedTemplates, webUrl);
  registerMarketingPresets(server, client, fetchPublishedTemplates, webUrl);
  registerMarketingGeneration(server, client, webUrl, fetchPublishedTemplates);
  registerHookPresets(server, fetchHooks, webUrl);
  const hooksTool = server.tool(
    "get_hook_presets",
    "Read opening Hook presets and user Hooks, including previews and public display copy. Pass marketing_template_id for compatibility and duration limits. For a browse-all picker, set include_incompatible to keep the full page and annotate compatibility; workflows can omit it for a compatible-only query. Use open_hook_presets for the standalone interactive catalog.",
    {
      marketing_template_id: z.string().min(1).optional(),
      include_incompatible: z.boolean().optional(),
      page: z.number().int().min(1).max(100).default(1),
      category: z
        .string()
        .optional()
        .describe(
          "Optional preset category filter (recommended, high_interruption, trust_building, tutorial, ugc_natural).",
        ),
      limit: z
        .number()
        .int()
        .optional()
        .describe("Max hooks per group. Default 24."),
    },
    async ({
      category,
      include_incompatible,
      limit,
      marketing_template_id,
      page,
    }) => {
      let selected: PlannedTemplate | undefined;
      if (marketing_template_id) {
        const catalog = await fetchPublishedTemplates();
        if ("error" in catalog) throw Error(catalog.error);
        selected = catalog.items.find(
          (item) => item.marketing_template_id === marketing_template_id,
        );
        if (!selected) throw Error("Published template unavailable");
      }
      function summarize(rows: HookTemplateRow[]) {
        return rows.flatMap((hook) => {
          if (!selected) return [summarizeHook(hook)];
          const compatible = acceptsHook(selected, hook.id);
          if (!compatible && !include_incompatible) return [];
          return [
            {
              ...summarizeHook(hook),
              compatible,
              ...(compatible
                ? { duration_range: selectedDurationRange(selected, hook.id) }
                : {}),
            },
          ];
        });
      }
      const pageSize = limit && limit > 0 ? Math.min(limit, 100) : 24;
      const params: Record<string, string> = {
        page: String(page),
        page_size: String(pageSize),
      };
      if (category) params.category = category;
      const presets = await client
        .get<HookTemplateRow[]>("/public/hook-templates/presets", params)
        .catch((e: unknown) => ({ code: -1, msg: String(e), data: [] }));
      if (presets.code !== 0) {
        return {
          content: [{ type: "text" as const, text: formatApiError(presets) }],
          isError: true,
        };
      }
      const user = await fetchUserHooks(page, pageSize);
      const hasNext = (response: ApiResponse<HookTemplateRow[]>) =>
        response.code === 0 &&
        (response.page?.has_more ??
          (response.page
            ? page * pageSize < response.page.total_count
            : response.data?.length === pageSize));
      const payload = {
        presets: summarize(presets.data ?? []),
        user: user.code === 0 ? summarize(user.data ?? []) : [],
        page,
        has_next: page < 100 && (hasNext(presets) || hasNext(user)),
        note: "Pass the selected Hook id in configuration.hook when quoting a Marketing generation; preserve its compatible template and duration.",
      };
      return {
        structuredContent: payload,
        content: [
          { type: "text" as const, text: JSON.stringify(payload, null, 2) },
        ],
      };
    },
  );

  hooksTool.update({
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
    _meta: {
      "openai/widgetAccessible": true,
      ui: { visibility: ["app", "model"] },
    },
  });

  if (client.authorizedWorkspaceId) return;
  const historyTool = server.tool(
    "get_marketing_generations",
    "List Marketing Studio ad generation history, with pagination and optional status, project and Hook filters. Returns task IDs and share links. Use open_marketing_result for a task result; browsing never resubmits it.",
    {
      page: z.number().int().optional(),
      page_size: z.number().int().optional(),
      status: z.enum(["pending", "running", "succeeded", "failed"]).optional(),
      project_id: z
        .string()
        .optional()
        .describe("Only tasks in this marketing project."),
      hooks_only: z
        .boolean()
        .optional()
        .describe("Only tasks that were generated with an opening hook."),
    },
    async ({ page, page_size, status, project_id, hooks_only }) => {
      const params: Record<string, string> = {
        module_type: "marketing_studio",
      };
      if (page) params.page = String(page);
      if (page_size) params.page_size = String(page_size);
      if (status) params.status = status;
      if (project_id) params.project_id = project_id;
      if (hooks_only) params.hooks_only = "true";
      const resp = await client.get<
        Array<{
          id: string;
          status: string;
          prompt: string;
          model?: string;
          module?: string;
          ratio?: string;
          duration?: number;
          hook_id?: string;
          hook?: { name?: string };
          charged_cost?: number;
          created_at?: string;
        }>
      >("/public/project/seedance/history", params);
      if (resp.code !== 0) {
        return {
          content: [{ type: "text" as const, text: formatApiError(resp) }],
          isError: true,
        };
      }
      const items = resp.data ?? [];
      if (items.length === 0) {
        return {
          structuredContent: { items: [], page: resp.page },
          content: [
            { type: "text" as const, text: "No Marketing generations yet." },
          ],
        };
      }
      const lines = [
        `Total ${resp.page?.total_count ?? items.length}, page ${page ?? 1}`,
        "",
        "| ID | Status | Share | Template | Hook | Ratio | Duration | Cost | Prompt |",
        "|---|---|---|---|---|---|---|---|---|",
      ];
      for (const it of items) {
        const promptPreview = (it.prompt ?? "")
          .replace(/\n/g, " ")
          .slice(0, 60);
        const hook = it.hook?.name ?? (it.hook_id ? "yes" : "—");
        lines.push(
          `| \`${it.id}\` | ${it.status} | [Link](${seedanceShareUrl(webUrl, it.id)}) | ${it.module ?? "—"} | ${hook} | ${it.ratio ?? "—"} | ${it.duration ?? "—"}s | ${it.charged_cost ?? 0} | ${promptPreview} |`,
        );
      }
      return {
        structuredContent: {
          items: items.map((item) => ({
            ...item,
            task_id: item.id,
            share_url: seedanceShareUrl(webUrl, item.id),
          })),
          page: resp.page,
        },
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    },
  );
  historyTool.update({
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  });
}
