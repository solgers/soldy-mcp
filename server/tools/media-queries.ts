import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type SoldyAPIClient, SoldyAuthorizationError } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import { audioCatalog } from "./audio/catalog.js";
import {
  audioTaskId,
  audioTaskKind,
  listAudioTasks,
  readAudioTask,
  readCatalog,
} from "./audio/queries.js";
import {
  checkQuantityFields,
  imageCount,
  readOnly,
  reply,
} from "./media-common.js";
import {
  type GenerationTask,
  quickOperations,
  readQuickAttempts,
} from "./quick.js";
import { quickQuery } from "./quick-filter.js";
import { modelCatalog, queryQuickModels } from "./quick-models.js";
import { imageIntent } from "./quick-recommendations.js";

export const mediaType = z.enum(["image", "video", "audio"]);
const modelQuery = quickQuery.extend({
  count: imageCount.optional(),
  media_type: mediaType,
  image_intent: imageIntent
    .optional()
    .describe(
      "Image selection goal. For masked_edit use the original canvas. For exact sizes pass resolution.",
    ),
  model: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Exact model ID. Omit to browse."),
  include_styles: z
    .boolean()
    .optional()
    .describe("Include Soul 2 style IDs and previews for image generation."),
});

async function models(
  client: SoldyAPIClient,
  query: z.infer<typeof modelQuery>,
) {
  const { media_type, include_styles, image_intent, ...filters } = query;
  if (image_intent && media_type !== "image")
    throw new Error("image_intent is only valid for images.");
  if (media_type === "audio") {
    const { model } = z
      .strictObject({ model: modelQuery.shape.model })
      .parse(filters);
    if (include_styles !== undefined)
      throw new Error("Styles are only available for images.");
    const catalog = await readCatalog(
      client,
      await client.getDefaultWorkspaceId(),
    );
    return reply(audioCatalog(catalog, model));
  }

  const { count, parameters, ...settings } = filters;
  checkQuantityFields(parameters);
  if (media_type !== "image" && count !== undefined)
    throw new Error("Only image models have a native count control.");
  const quick = {
    media_type,
    ...settings,
    parameters:
      count === undefined ? parameters : { ...parameters, num_images: count },
  };
  const catalog = await queryQuickModels(client, quick, {
    requireMask: image_intent === "masked_edit",
  });
  const result = modelCatalog(quick, catalog, image_intent);
  if (!include_styles) return result;
  if (
    media_type !== "image" ||
    !catalog.models.some(
      (m) =>
        m.provider === "higgsfield" || (m.template_id ?? m.id) === "soul-2",
    )
  )
    throw new Error("Select an available Soul 2 image model for styles.");
  const response = await client.get("/public/project/image/soul2/styles");
  if (response.code !== 0) throw new Error(formatApiError(response));
  const styles = z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        preview_url: z.string().optional(),
      }),
    )
    .parse(response.data);
  const summary: { type: "text"; text: string } = {
    type: "text",
    text: JSON.stringify({ styles }),
  };
  return {
    content: [...result.content, summary],
    structuredContent: { ...result.structuredContent, styles },
  };
}

export const taskId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const taskQuery = z.strictObject({
  media_type: mediaType,
  task_id: taskId.optional(),
  task_ids: z
    .array(taskId)
    .min(1)
    .max(8)
    .optional()
    .describe(
      "Task IDs in the requested order. Do not combine with any other filters.",
    ),
  include_attempts: z
    .boolean()
    .optional()
    .describe("Image or video retry history for one task_id."),
  page: z.int().positive().optional(),
  page_size: z.int().min(1).max(100).optional(),
  project_id: z.string().min(1).optional(),
  kind: audioTaskKind.optional(),
  cursor: z.string().min(1).max(1024).optional(),
});

type TaskRead<T> = { index: number; task_id: string } & (
  | { task: T }
  | { error: string }
);

// Report each read as it settles so a slow sibling cannot hide a credential
// failure or discard another task's status at the end of a bounded wait.
export async function visitTasks<T>(
  ids: string[],
  lookup: (id: string) => Promise<T>,
  accept: (item: TaskRead<T>) => void,
) {
  const parallel = 3;
  for (let offset = 0; offset < ids.length; offset += parallel) {
    const group = ids.slice(offset, offset + parallel);
    await Promise.all(
      group.map(async (task_id, i) => {
        const ref = { index: offset + i, task_id };
        let task: T;
        try {
          task = await lookup(task_id);
        } catch (error) {
          if (error instanceof SoldyAuthorizationError) throw error;
          accept({
            ...ref,
            error:
              "Task unavailable. Check the ID and workspace before trying again.",
          });
          return;
        }
        accept({ ...ref, task });
      }),
    );
  }
}

export async function readBatch<T>(
  ids: string[],
  lookup: (id: string) => Promise<T>,
) {
  const items: TaskRead<T>[] = [];
  await visitTasks(ids, lookup, (item) => {
    items[item.index] = item;
  });
  return {
    items,
    total_count: items.length,
    failed_count: items.filter((item) => "error" in item).length,
  };
}

export async function taskLookup(
  client: SoldyAPIClient,
  media_type: z.infer<typeof mediaType>,
  mode: "results" | "status" = "results",
) {
  const workspace =
    media_type === "audio" ? await client.getDefaultWorkspaceId() : undefined;
  // Waiting only needs the state. Do not sign media or retrieve display URLs.
  const quick = quickOperations(client);
  const readTask = mode === "status" ? quick.readRecord : quick.readTask;
  return async (id: string) => {
    if (media_type === "audio" && workspace)
      return readAudioTask(client, workspace, id);
    if (media_type === "audio") throw new Error("Select a workspace.");
    const task = await readTask(media_type, id);
    if (task.id !== id) throw new Error("Unexpected Quick task ID.");
    return task;
  };
}

async function tasks(client: SoldyAPIClient, query: z.infer<typeof taskQuery>) {
  const { media_type, task_id, task_ids, include_attempts, ...filters } = query;
  if (media_type === "audio") {
    if (
      include_attempts !== undefined ||
      filters.project_id !== undefined ||
      filters.page !== undefined
    )
      throw new Error("Use kind, cursor and page_size to browse audio tasks.");
    if (task_id) audioTaskId.parse(task_id);
    if (task_ids) z.array(audioTaskId).parse(task_ids);
  } else if (filters.kind !== undefined || filters.cursor !== undefined) {
    throw new Error("Only audio history accepts kind and cursor.");
  }
  if ((task_ids || task_id) && Object.keys(filters).length)
    throw new Error("Do not mix task IDs with history filters.");
  if (task_ids && (task_id || include_attempts !== undefined))
    throw new Error("Pass task_ids without task_id or include_attempts.");
  if (include_attempts && !task_id)
    throw new Error("include_attempts requires task_id.");
  if (task_id && include_attempts && media_type !== "audio") {
    const items = await readQuickAttempts(client, media_type, task_id);
    return reply({ items, total_count: items.length, page: 1 });
  }
  if (task_ids || task_id) {
    const lookup = await taskLookup(client, media_type);
    if (task_id)
      return reply({ items: [await lookup(task_id)], total_count: 1, page: 1 });
    if (task_ids) return reply(await readBatch(task_ids, lookup));
  }
  if (media_type === "audio") return listAudioTasks(client, filters);
  const { page = 1, page_size = 20, project_id } = filters;
  const response = await client.get<GenerationTask[]>(
    `/public/project/${media_type}/tasks`,
    {
      page: String(page),
      page_size: String(page_size),
      ...(client.authorizedWorkspaceId && {
        workspace_id: client.authorizedWorkspaceId,
      }),
      ...(project_id && { project_id }),
    },
  );
  if (response.code !== 0) throw new Error(formatApiError(response));
  const items = response.data ?? [];
  return reply({
    items,
    total_count: response.page?.total_count ?? items.length,
    page,
  });
}

export function registerMediaQueries(
  server: McpServer,
  client: SoldyAPIClient,
) {
  server.registerTool(
    "get_models",
    {
      title: "Explore generation models",
      description:
        "Find models by media_type. Honor a compatible named model. Otherwise use the default when it fits, or a shortlisted model whose purpose matches the task. Check descriptions and live limits. For images or video, combine constraints for a recommendation and exclusions. For audio, pass only media_type and an optional model ID. Select a compatible voice with get_audio_voices.",
      inputSchema: modelQuery,
      annotations: readOnly,
    },
    async (query) => models(client, query),
  );

  server.registerTool(
    "get_tasks",
    {
      title: "Check generation tasks",
      description:
        "Read items for one media_type. Pass task_id for one task or 1-8 task_ids for an ordered snapshot with per-item errors. Browse image/video with page, page_size and project_id, or your speech and voice change history with kind, cursor and page_size. Check clones with get_audio_voices. Use results for display, source_results when available for reusable inputs and output_url for finished audio links. For a requested preview, use show_quick_result for one image, video or audio task, or show_batch_results for a gallery.",
      inputSchema: taskQuery,
      annotations: readOnly,
    },
    async (query) => tasks(client, query),
  );
}
