import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { publicMode } from "./visual-input.js";

// Public generation receipts can be passed directly to jobs_wait.
export function jobReceipt(job_id?: string) {
  return { job_id, jobs: job_id ? [{ index: 0, job_id }] : [] };
}

export function jobRecord<T extends { id?: string }>({ id, ...fields }: T) {
  if (
    "model" in fields &&
    typeof fields.model === "string" &&
    "mode" in fields &&
    typeof fields.mode === "string"
  )
    return {
      ...fields,
      job_id: id,
      mode: publicMode(fields.mode),
    };
  return { ...fields, job_id: id };
}

export function jobMediaType(
  id: unknown,
): "image" | "video" | "audio" | undefined {
  if (typeof id !== "string") return;
  if (id.startsWith("imgtask_")) return "image";
  if (id.startsWith("vidtask_")) return "video";
  if (id.startsWith("audiotask_")) return "audio";
}

// Only these task states can reach the gallery.
export const mediaTaskStatus = z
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

export const imageCount = z
  .int()
  .min(1)
  .max(4)
  .describe(
    "Images in one task. Default 1. Use a count supported by the model and mode.",
  );
export const outputCount = z
  .int()
  .min(1)
  .max(6)
  .describe(
    "Outputs with identical settings. Default 1. Use a separate batch tool for different settings.",
  );

export function checkQuantityFields(parameters?: Record<string, unknown>) {
  if (parameters && ("count" in parameters || "num_images" in parameters))
    throw new Error("Use only params.count. Each batch item has one output.");
}

export const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

export function reply(data: Record<string, unknown>): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: "text", text: JSON.stringify(data) }],
  };
}

export const quotedPrice = z.strictObject({
  workspace_id: z.string().min(1),
  credits: z.int().nonnegative(),
});

export const confirmedBilling = quotedPrice.extend({
  quote_id: z.string().regex(/^[a-f0-9]{64}$/),
});
