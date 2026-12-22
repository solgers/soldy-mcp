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
import { readPresets } from "./audio/queries.js";
import { indexedJobs, jobResult, jobStatus } from "./jobs-wait.js";
import { jobMediaType, readOnly, reply } from "./media-common.js";
import { readBatch, taskLookup } from "./media-queries.js";
import { audioDetails, quickDetails, quickReferences } from "./quick-result.js";

const resourceUri = "ui://soldy/batch-results.html";

const galleryQuery = z.strictObject({ jobs: indexedJobs(24) });
const galleryJob = jobResult.omit({
  thumbnail_url: true,
  cashback: true,
});
const galleryItem = z.strictObject({
  id: z.string(),
  type: z.enum(["image", "video", "audio"]),
  status: jobResult.shape.status.exclude(["lookup_failed"]),
  model: z.string(),
  params: z.looseObject({ prompt: z.string() }),
  results: z
    .strictObject({
      rawUrl: z.string(),
      thumbnailUrl: z.string().optional(),
      durationSec: z.number().optional(),
    })
    .optional(),
});
const galleryOutput = z.strictObject({
  all_found: z.boolean(),
  jobs: z.array(galleryJob),
  items: z.array(galleryItem),
});

async function gallery(
  client: SoldyAPIClient,
  { jobs }: z.infer<typeof galleryQuery>,
) {
  const ordered = [...jobs].sort((a, b) => a.index - b.index);
  const lookups = new Map<string, ReturnType<typeof taskLookup>>();
  const { items } = await readBatch(
    ordered.map((job) => job.job_id),
    async (id) => {
      const type = jobMediaType(id);
      if (!type) throw new Error("Invalid generation ID.");
      const lookup = lookups.get(type) ?? taskLookup(client, type);
      lookups.set(type, lookup);
      return (await lookup)(id);
    },
  );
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
  const found: z.infer<typeof galleryItem>[] = [];
  const results = items.map((item): z.infer<typeof galleryJob> => {
    const ref = ordered[item.index];
    if (!ref || ref.job_id !== item.job_id)
      throw new Error("Unexpected gallery job.");
    const type = jobMediaType(ref.job_id);
    const task = "task" in item ? item.task : undefined;
    const status = jobStatus(task?.status);
    if (
      !type ||
      !task ||
      status === "lookup_failed" ||
      "kind" in task !== (type === "audio")
    ) {
      return {
        ...ref,
        type,
        status: "lookup_failed",
        retryable: "error" in item && item.retryable,
        error:
          "error" in item && item.retryable
            ? "Task lookup temporarily unavailable."
            : "Task unavailable. Check the ID and workspace.",
      };
    }

    // Keep prompts, private recordings and source URLs out of both public outputs.
    const model = task.model ?? "";
    let params: z.infer<typeof galleryItem>["params"];
    let rawUrl: string | undefined;
    let thumbnailUrl: string | undefined;
    if ("kind" in task) {
      const { url, ...details } = audioDetails(task);
      const gender =
        task.preset_voice_id && genders.get(model)?.get(task.preset_voice_id);
      params = {
        ...details,
        prompt: "",
        ...(gender && { voice_gender: gender }),
      };
      rawUrl = url;
    } else if (type !== "audio") {
      params = {
        ...quickDetails(task),
        prompt: "",
        ...(task.ratio && { aspect_ratio: task.ratio }),
      };
      if (task.status === "succeeded") {
        [rawUrl] = quickResultUrls(type, task);
        if (rawUrl) {
          thumbnailUrl =
            mediaUrl(task.results?.thumbnail_url) ??
            mediaUrl(task.results?.poster_url);
          if (task.media_variant) params.media_variant = task.media_variant;
          if (task.media_expires_at)
            params.media_expires_at = task.media_expires_at;
          const images = quickReferences(task).slice(0, 5);
          if (images.length) references.set(ref.job_id, images);
        }
      }
    } else {
      throw new Error("Invalid audio task.");
    }
    found.push({
      id: ref.job_id,
      type,
      status,
      model,
      params,
      ...(rawUrl && {
        results: {
          rawUrl,
          ...(thumbnailUrl && { thumbnailUrl }),
          ...(typeof params.duration === "number" && {
            durationSec: params.duration,
          }),
        },
      }),
    });
    return {
      ...ref,
      type,
      status,
      ...(model && { model }),
      ...(rawUrl && { result_url: rawUrl }),
    };
  });
  const result = reply({
    all_found: found.length === jobs.length,
    jobs: results,
    items: found,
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
    "show_generation_by_ids",
    {
      title: "Show generations by IDs",
      description:
        "Display 1–24 image, video or audio jobs together in one gallery, sorted by index, 12 per page. For independent batches, call once when jobs_wait shows no active tasks across groups and at least one terminal task. Pass the original jobs array of {index, job_id} pairs, including failed and unresolved jobs. Use unique indices across groups. Also use to reopen requested previews. Use get_tasks for text progress. No history lookup or generation.",
      inputSchema: galleryQuery,
      outputSchema: galleryOutput,
      annotations: readOnly,
      _meta: {
        ...appAndModel,
        ui: { ...appAndModel.ui, resourceUri },
        "openai/outputTemplate": resourceUri,
      },
    },
    async (query, { signal }) => gallery(await client.forBatch(signal), query),
  );
}
