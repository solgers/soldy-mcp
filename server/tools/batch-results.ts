import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import {
  appAndModel,
  createViewReader,
  mediaOrigins,
  readView,
  renderDownloadScript,
  renderView,
} from "../ui/resources.js";
import {
  mediaUrl,
  quickResultUrls,
  registerResultResource,
  resultDetails,
} from "../ui/results.js";
import { audioTaskId, readPresets } from "./audio/queries.js";
import { readOnly, reply } from "./media-common.js";
import { mediaType, readBatch, taskId, taskLookup } from "./media-queries.js";
import { audioDetails, quickDetails, quickReferences } from "./quick-result.js";

const resourceUri = "ui://soldy/batch-results.html";
const status = z
  .enum([
    "succeeded",
    "failed",
    "cancelled",
    "canceled",
    "pending",
    "queued",
    "running",
    "processing",
    "in_progress",
    "generating",
    "submitted",
    "unknown",
  ])
  .catch("unknown");

const galleryQuery = z.strictObject({
  media_type: mediaType,
  task_ids: z
    .array(taskId)
    .min(1)
    .max(24)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Pass distinct task IDs.",
    )
    .describe("Only submitted task IDs, in the original request order."),
});

// Each batch entry produces one output. Keep inaccessible tasks in their
// original positions without exposing inputs, provider errors or recordings.
async function gallery(
  client: SoldyAPIClient,
  { media_type, task_ids }: z.infer<typeof galleryQuery>,
) {
  if (media_type === "audio") z.array(audioTaskId).parse(task_ids);
  const lookup = await taskLookup(client, media_type);
  const { items } = await readBatch(task_ids, lookup);
  // The catalog labels presets, never personal voices. Look up each model
  // at most once, and don't block a playable result on missing labels.
  const models = new Set<string>();
  for (const item of items) {
    if (!("task" in item)) continue;
    const { task } = item;
    if ("kind" in task && task.status === "succeeded" && task.preset_voice_id)
      models.add(task.model);
  }
  const genders = new Map<string, Map<string, string | undefined>>();
  if (models.size) {
    const workspace = await client.getDefaultWorkspaceId();
    const signal = AbortSignal.timeout(2000);
    await readBatch([...models], async (model) => {
      const presets = await readPresets(client, workspace, model, signal);
      genders.set(
        model,
        new Map(presets.map((preset) => [preset.id, preset.gender])),
      );
    });
  }
  const references = new Map<string, string[]>();
  const result = reply({
    media_type,
    items: items.map((item) => {
      const { index, task_id } = item;
      const task = "task" in item ? item.task : undefined;
      const ref = {
        index,
        task_id,
        status: task ? status.parse(task.status) : "unavailable",
      };
      if (!task) return ref;
      if (media_type === "audio") {
        if (!("kind" in task)) return ref;
        const gender =
          task.preset_voice_id &&
          genders.get(task.model)?.get(task.preset_voice_id);
        return {
          ...ref,
          ...audioDetails(task),
          ...(gender && { voice_gender: gender }),
        };
      }
      if ("kind" in task) return ref;
      const details = { ...ref, ...quickDetails(task) };
      if (task.status !== "succeeded") return details;
      const [url] = quickResultUrls(media_type, task);
      const thumbnail =
        mediaUrl(task.results?.thumbnail_url) ??
        mediaUrl(task.results?.poster_url);
      if (!url) return details;
      // Match by task, not position: each poll omits completed items.
      const images = quickReferences(task).slice(0, 5);
      if (task_id && images.length) references.set(task_id, images);
      // readTask resolved access for this caller. Never project source_results.
      return {
        ...details,
        url,
        thumbnail_url: thumbnail,
        ...(task.media_variant && { media_variant: task.media_variant }),
        ...(task.media_expires_at && {
          media_expires_at: task.media_expires_at,
        }),
      };
    }),
  });
  // The widget alone receives public reference previews. Keep both the
  // transcript and the structured batch result free of user inputs.
  if (references.size)
    result._meta = { "soldy/referenceImages": Object.fromEntries(references) };
  return result;
}

export function registerBatchResults(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
  const readHtml = createViewReader(() =>
    renderView(readView("results/batch.html.tmpl"), {
      ...resultDetails(webUrl),
      styles: readView("results/batch.css"),
      downloadStyles: readView("shared/download.css"),
      download: renderDownloadScript(),
      bridge: readView("shared/card.js"),
      script: readView("results/batch.js"),
      mediaOrigins: JSON.stringify(mediaOrigins),
    }),
  );
  registerResultResource(server, webUrl, "batch-results", readHtml);
  server.registerTool(
    "show_batch_results",
    {
      title: "Show batch results",
      description:
        "Display 1–24 specific image, video or audio tasks of one type in one gallery, 12 per page. Pass the submitted IDs in order, including failed tasks. Use get_tasks for text progress. No history lookup or generation.",
      inputSchema: galleryQuery,
      annotations: readOnly,
      _meta: {
        ...appAndModel,
        ui: { ...appAndModel.ui, resourceUri },
        "openai/outputTemplate": resourceUri,
      },
    },
    async (query) => gallery(client, query),
  );
}
