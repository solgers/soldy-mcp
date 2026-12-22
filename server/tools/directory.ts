import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import { generationResult } from "../ui/results.js";
import { registerMaterialBrowser } from "./assets/materials.js";
import { readMarketingGeneration } from "./marketing/generation.js";
import type { HookTemplateRow } from "./marketing/hooks.js";
import {
  type MarketingTemplateRow,
  toPlannedTemplates,
} from "./marketing/register.js";
import {
  type GenerationTask,
  readQuickAttempts,
  resolveQuickTask,
} from "./quick.js";
import { quickQuery } from "./quick-filter.js";
import { type ModelParam, queryQuickModels } from "./quick-models.js";
import { registerRecastLookup } from "./recast/gallery.js";
import { readRecastGeneration } from "./recast/generation.js";
import { registerWorkspaceLookup } from "./workspace.js";

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};
const mediaType = z.enum(["image", "video"]);
const taskId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const pagination = {
  page: z.number().int().positive().optional(),
  page_size: z.number().int().min(1).max(100).optional(),
};

function result(data: Record<string, unknown>): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: "text", text: JSON.stringify(data) }],
  };
}

function rows<T>(response: ApiResponse<T[]>): T[] {
  if (response.code !== 0) throw new Error(formatApiError(response));
  return response.data ?? [];
}

// The directory only publishes public controls. Never return raw provider metadata.
const publicSettings = z.enum([
  "duration",
  "ratio",
  "resolution",
  "generate_audio",
  "image_size",
  "num_images",
  "quality",
  "output_format",
]);
function publicControls(params: ModelParam[] | undefined) {
  const controls = (params ?? []).flatMap((p) => {
    if (!publicSettings.safeParse(p.key).success) return [];
    const {
      key,
      type,
      required,
      values,
      min,
      max,
      default: initial,
      modes,
      when,
    } = p;
    return [
      { key, type, required, values, min, max, default: initial, modes, when },
    ];
  });
  return controls.length ? controls : undefined;
}

function quickSummary(media: "image" | "video", task: GenerationTask) {
  const { structuredContent } = generationResult(media, task, "");
  return {
    job_id: task.id,
    project_id: task.project_id,
    model: task.model,
    created_at: task.created_at,
    status: task.status,
    urls: structuredContent?.urls,
    poster: structuredContent?.poster,
    media_variant: task.media_variant,
    media_expires_at: task.media_expires_at,
  };
}

// Register each lookup explicitly. Keep recipes, prompts, input assets, raw
// provider responses and widget actions out of both MCP result channels.
export function registerDirectoryTools(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
  apiUrl: string,
): void {
  const workspace = client.authorizedWorkspaceId;
  if (!workspace) throw new Error("An authorized workspace is required.");

  registerWorkspaceLookup(server, client, "View workspace and credits");
  registerMaterialBrowser(server, client, "directory");
  registerRecastLookup(server, apiUrl, "directory");

  server.registerTool(
    "get_marketing_templates",
    {
      title: "Browse Marketing templates",
      description:
        "List published Soldy Marketing templates with names, categories and preview links.",
      inputSchema: pagination,
      annotations,
    },
    async ({ page = 1, page_size = 20 }) => {
      const response = await client.get<MarketingTemplateRow[]>(
        "/public/marketing/templates",
        { page: String(page), page_size: String(page_size) },
      );
      const items = toPlannedTemplates(rows(response)).map((template) => ({
        marketing_template_id: template.marketing_template_id,
        name: template.name,
        category: template.category,
        preview_url: template.preview_url,
        poster_url: template.poster_url,
      }));
      return result({ items, page, total_count: response.page?.total_count });
    },
  );

  server.registerTool(
    "get_hook_presets",
    {
      title: "Browse ad openings",
      description:
        "List published Soldy ad opening presets and preview links, optionally filtered by category.",
      inputSchema: {
        ...pagination,
        category: z.string().trim().min(1).max(100).optional(),
      },
      annotations,
    },
    async ({ page = 1, page_size = 20, category }) => {
      const response = await client.get<HookTemplateRow[]>(
        "/public/hook-templates/presets",
        {
          page: String(page),
          page_size: String(page_size),
          ...(category && { category }),
        },
      );
      const items = rows(response).map((hook) => ({
        hook_id: hook.id,
        name: hook.name,
        category: hook.category,
        video_url: hook.video_url,
        poster_url: hook.poster_url,
      }));
      return result({ items, page, total_count: response.page?.total_count });
    },
  );

  server.registerTool(
    "get_quick_models",
    {
      title: "List Quick models",
      description:
        "Compare current Quick model capabilities, optionally filtering by output settings, mode and reference counts. Returns exclusion reasons for incompatible models.",
      inputSchema: quickQuery.extend({
        parameters: z
          .partialRecord(
            publicSettings,
            z.union([z.string(), z.number(), z.boolean()]),
          )
          .optional(),
      }),
      annotations,
    },
    async (query) => {
      const { models, exclusions } = await queryQuickModels(client, query);
      const items = models.map(
        ({ id, label, provider, modes, params, input_profiles }) => ({
          id,
          label,
          provider,
          modes,
          ...(input_profiles?.length
            ? {
                input_profiles: input_profiles
                  .filter((p) => modes?.includes(p.mode))
                  .map((p) => ({
                    mode: p.mode,
                    when: p.when,
                    params: publicControls(p.params),
                  })),
              }
            : { params: publicControls(params) }),
        }),
      );
      return result({ media_type: query.media_type, items, exclusions });
    },
  );

  server.registerTool(
    "get_quick_tasks",
    {
      title: "View Quick tasks",
      description:
        "Read existing image or video task statuses and output links in the authorized workspace. Supply a job ID to get or refresh display links for one task. Paginated lists with an optional project filter return stored previews.",
      inputSchema: z.strictObject({
        media_type: mediaType,
        job_id: taskId.optional(),
        project_id: z.string().trim().min(1).max(100).optional(),
        ...pagination,
      }),
      annotations,
    },
    async ({ media_type, job_id, project_id, page, page_size }) => {
      if (job_id) {
        if (project_id || page || page_size)
          throw new Error("Use job_id without browse filters.");
        // The single-task endpoint polls providers. Read the stored snapshot
        // from the workspace-scoped history and return only the requested ID.
        const attempts = await readQuickAttempts(client, media_type, job_id);
        const task = attempts.find((item) => item.id === job_id);
        if (!task)
          throw new Error("Task not found in the authorized workspace.");
        const current = await resolveQuickTask(
          client,
          media_type,
          job_id,
          task,
        );
        const items = [quickSummary(media_type, current)];
        return result({ items, page: 1, total_count: items.length });
      }
      const response = await client.get<GenerationTask[]>(
        `/public/project/${media_type}/tasks`,
        {
          workspace_id: workspace,
          page: String(page ?? 1),
          page_size: String(page_size ?? 20),
          ...(project_id && { project_id }),
        },
      );
      const items = rows(response).map((task) =>
        quickSummary(media_type, task),
      );
      return result({
        items,
        page: page ?? 1,
        total_count: response.page?.total_count,
      });
    },
  );

  server.registerTool(
    "get_studio_generation_status",
    {
      title: "View Studio task status",
      description:
        "Read the saved status and available output links of a Marketing or Recast task in the authorized workspace.",
      inputSchema: { studio: z.enum(["marketing", "recast"]), job_id: taskId },
      annotations,
    },
    async ({ studio, job_id }) => {
      const read =
        studio === "marketing" ? readMarketingGeneration : readRecastGeneration;
      const { structuredContent: task }: CallToolResult = await read(
        client,
        webUrl,
        job_id,
      );
      return result({
        studio,
        job_id,
        status: task?.status,
        urls: task?.urls,
        poster: task?.poster,
      });
    },
  );
}
