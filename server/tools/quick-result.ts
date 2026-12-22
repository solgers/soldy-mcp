import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SoldyAPIClient } from "../api/client.js";
import { publicMediaUrl, referenceImages } from "../ui/results.js";
import { audioTaskId, readAudioPreview } from "./audio/queries.js";
import type { GenerationTask } from "./quick.js";
import { publicMode } from "./visual-input.js";

// Some video providers leave the reservation in charged_cost after settling
// credit_cost. Never label a pending reservation as the final charge.
export function quickDetails(task: GenerationTask) {
  const reserved = task.credit_reserved && !task.credit_committed;
  const settled = task.status === "succeeded" && !reserved;
  const charged = task.credit_cost ?? task.charged_cost;
  const resolution = task.resolution || task.image_size;
  return {
    ...(task.model && { model: task.model }),
    ...(task.mode && { mode: publicMode(task.mode) }),
    ...(resolution && { resolution }),
    ...(task.ratio && { ratio: task.ratio }),
    ...(task.duration && { duration: task.duration }),
    ...(task.output_format && { format: task.output_format }),
    ...(task.quality && { quality: task.quality }),
    ...(task.created_at && { created_at: task.created_at }),
    ...(settled && charged != null && { charged_cost: charged }),
    ...(settled &&
      task.credit_cost != null && { credit_cost: task.credit_cost }),
    ...(reserved &&
      task.charged_cost != null &&
      !["failed", "cancelled", "canceled"].includes(task.status ?? "") && {
        reserved_credit_cost: task.charged_cost,
      }),
  };
}

// Only public image slots may appear as references. Ignore arbitrary
// request fields, videos, masks, and audio slots.
export function quickReferences(task: GenerationTask) {
  const urls = Object.entries(task.input_assets ?? {}).flatMap(
    ([key, value]) => {
      if (!/^(?:(?:first|last|reference|start|end)_)?image_urls?$/.test(key))
        return [];
      return (Array.isArray(value) ? value : [value]).map((item: unknown) =>
        item && typeof item === "object" && "url" in item ? item.url : item,
      );
    },
  );
  return referenceImages(urls);
}

type AudioTask = Awaited<ReturnType<typeof readAudioPreview>>["task"];

export function audioDetails(task: AudioTask) {
  const url =
    task.status === "succeeded" ? publicMediaUrl(task.output_url) : undefined;
  const format = url
    ?.match(/\.(mp3|wav|flac|aac|m4a|ogg)$/i)?.[1]
    ?.toLowerCase();
  return {
    model: task.model,
    mode: task.kind,
    ...(task.voice_name && { voice_name: task.voice_name }),
    ...(task.created_at && { created_at: task.created_at }),
    ...(task.duration_ms &&
      task.duration_ms > 0 && { duration: task.duration_ms / 1000 }),
    ...(format && { format }),
    ...(task.status === "succeeded" && { charged_cost: task.credits }),
    ...(task.status === "running" && { reserved_credit_cost: task.credits }),
    ...(url && { url }),
  };
}

export async function audioResult(
  client: SoldyAPIClient,
  id: string,
): Promise<CallToolResult> {
  audioTaskId.parse(id);
  const { task, text } = await readAudioPreview(
    client,
    await client.getDefaultWorkspaceId(),
    id,
  );
  const { url, ...details } = audioDetails(task);
  const content: CallToolResult["content"] = [
    { type: "text", text: `Audio task ${id} (${task.model}): ${task.status}` },
  ];
  if (url) content.push({ type: "resource_link", uri: url, name: "Audio 1" });
  return {
    content,
    ...(url && text && { _meta: { "soldy/speechText": { job_id: id, text } } }),
    structuredContent: {
      ...details,
      kind: "audio",
      job_id: id,
      status_tool: "show_quick_result",
      status: task.status,
      urls: url ? [url] : [],
    },
  };
}
