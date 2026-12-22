import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import {
  activeParameters,
  profileSettings,
  querySettings,
  quickQuery,
  slotMax,
} from "./quick-filter.js";
import { type QuickModel, queryQuickModels } from "./quick-models.js";

import { asset } from "./visual-input.js";
export const quoteQuery = quickQuery
  .omit({ inputs: true, files: true })
  .extend({
    model: z.string().min(1),
    mode: z.string().min(1),
    input_assets: z
      .record(z.string(), z.union([asset, z.array(asset)]))
      .optional()
      .describe(
        "Same reference slots as generation. URLs are counted, never downloaded or uploaded.",
      ),
    video_seconds: z
      .record(z.string(), z.number().positive())
      .optional()
      .describe(
        "Total verified input seconds per video slot, separate from output duration.",
      ),
  });
const offerSchema = z.object({
  campaign: z.string().optional(),
  mode: z.string().optional(),
  remaining: z.number().int().nonnegative().optional(),
  blocked: z.string().optional(),
  max_duration_seconds: z.number().int().positive().optional(),
  plan_benefit: z.boolean().optional(),
  next_change_at: z.string().optional(),
});

// Match expandQuickGenerationProductInput in the API. Reserve one primary
// per selected card before filling spare slots with distinct product views.
function imageEstimateURLs(cards: z.infer<typeof asset>[]) {
  const urls = new Set(
    cards.map((card) => (typeof card === "string" ? card : card.url)),
  );
  for (const card of cards) {
    if (typeof card === "string" || !card.product_urls) continue;
    if (new Set([card.url, ...card.product_urls]).size > 30)
      throw new Error("A product supports at most 30 selected views.");
    for (const view of card.product_urls) urls.add(view);
  }
  return [...urls];
}

type QuickExecution = {
  prompt?: string;
  batch?: { workspace: string; available: number; registry: QuickModel[] };
};

export async function resolveQuickSettings(
  client: SoldyAPIClient,
  query: z.infer<typeof quoteQuery>,
  execution?: QuickExecution,
  registry?: QuickModel[],
) {
  const batch = execution?.batch;
  const {
    media_type: media,
    model,
    mode,
    video_seconds = {},
    input_assets = {},
    ...settings
  } = query;
  const inputs = { image: 0, video: 0, audio: 0 };
  const assets: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(input_assets)) {
    const items = Array.isArray(value) ? value : [value];
    if (!items.length) continue;
    const kind = key.includes("image")
      ? "image"
      : key.includes("video")
        ? "video"
        : key.includes("audio")
          ? "audio"
          : undefined;
    if (!kind) throw new Error(`Unknown input slot: ${key}`);
    if (kind === "video" && !video_seconds[key])
      throw new Error(`Supply verified video_seconds for ${key}`);
    // Image generation fills spare slots with extra product views after
    // reserving the primaries. Video reference slots count expanded views.
    const videoRefs = media === "video" && key === "image_url";
    assets[key] =
      (media === "image" && key === "image_urls") || videoRefs
        ? imageEstimateURLs(items)
        : items.map((item) => (typeof item === "string" ? item : item.url));
    if (key !== "image_mask_url")
      inputs[kind] += videoRefs ? assets[key].length : items.length;
  }
  if (
    Object.keys(video_seconds).some(
      (key) => !key.includes("video") || !Object.hasOwn(assets, key),
    )
  )
    throw new Error("Each video duration must match a supplied video slot.");
  const result = await queryQuickModels(
    client,
    {
      media_type: media,
      model,
      mode,
      inputs,
      ...settings,
    },
    { registry: batch?.registry ?? registry },
  );
  const entry = result.models[0];
  if (!entry)
    throw new Error(
      result.exclusions?.[0]?.reasons
        .join(", ")
        .replaceAll("num_images", "count") ||
        "No compatible Quick configuration.",
    );
  const params = entry.input_profiles?.[0]?.params ?? entry.params ?? [];
  // Discovery matches aggregate counts by media type. Concrete requests must
  // also fill each active slot (e.g. one first frame and one last frame).
  if (batch || (media === "video" && Object.keys(assets).length > 0)) {
    for (const slot of params) {
      if (slot.type !== "file") continue;
      const value = input_assets[slot.key];
      const count = Array.isArray(value) ? value.length : value ? 1 : 0;
      const min = Math.max(slot.min_count ?? 0, slot.required ? 1 : 0);
      if (count < min || count > slotMax(slot, entry.provider, mode))
        throw new Error(`Invalid reference count for ${slot.key}.`);
    }
  }
  // Single estimates can be price inquiries. An executable batch must be
  // complete before its first paid request leaves the MCP server.
  if (
    execution &&
    !execution.prompt?.trim() &&
    params.some((param) => param.key === "prompt" && param.required)
  )
    throw new Error("A prompt is required for this model and mode.");
  for (const key of Object.keys(assets)) {
    if (
      key === "image_mask_url" &&
      entry.supports_image_mask &&
      mode === "image_to_image"
    )
      continue;
    const slot = params.find((p) => p.key === key && p.type === "file");
    if (!slot) throw new Error(`Unsupported slot: ${key}`);
    if (media === "image" && key === "image_urls" && assets.image_urls) {
      if (!slot.max_count || slot.max_count < 1)
        throw new Error("Image reference limit is unavailable.");
      assets.image_urls = assets.image_urls.slice(0, slot.max_count);
    }
  }
  const controls = querySettings(query);
  const selected = profileSettings(
    params,
    mode,
    controls,
    media === "image",
    entry.id,
  );
  const { values } = activeParameters(params, mode, selected);
  const parameters = Object.fromEntries(
    Array.from(selected.keys(), (key) => [key, values.get(key)]),
  );
  if (
    assets.image_mask_url &&
    (assets.image_mask_url.length !== 1 ||
      !assets.image_urls?.length ||
      ["ratio", "image_size", "resolution", "aspect_ratio"].some((key) =>
        selected.has(key),
      ))
  )
    throw new Error("Use one mask with a base image and omit size and ratio.");
  const hasMedia = Object.keys(assets).length > 0;
  const duration = Number(values.get("duration") ?? 0);
  const count = Number(values.get("num_images") ?? 1);
  if (batch && count !== 1)
    throw new Error("Each batch item must produce one output.");
  return {
    parameters,
    hasMedia,
    video_seconds,
    assets,
    duration,
    count,
    values,
  };
}

export async function quoteQuick(
  client: SoldyAPIClient,
  query: z.infer<typeof quoteQuery>,
  execution?: QuickExecution,
  registry?: QuickModel[],
) {
  const batch = execution?.batch;
  const { media_type: media, model, mode } = query;
  const {
    parameters,
    hasMedia,
    video_seconds,
    assets,
    duration,
    count,
    values,
  } = await resolveQuickSettings(client, query, execution, registry);
  const spec = { model, mode, parameters };
  const [price, offer, available, workspace] = await Promise.all([
    client.post<number>(
      `/public/${media}/estimate`,
      media === "video"
        ? { ...spec, has_media: hasMedia, video_seconds }
        : { ...spec, input_assets: assets },
    ),
    client.get("/public/project/quick-offer", {
      media,
      model,
      mode,
      has_media: String(hasMedia),
      ...(media === "video"
        ? { benefit_limits: "true" }
        : {
            resolution: String(values.get("resolution") ?? ""),
            num_images: String(count),
          }),
    }),
    batch?.available ?? client.availableCredits(),
    batch?.workspace ?? client.getDefaultWorkspaceId(),
  ]);
  if (price.code !== 0) throw new Error(formatApiError(price));
  if (offer.code !== 0) throw new Error(formatApiError(offer));
  const credits = z.number().int().nonnegative().parse(price.data);
  const benefit = offerSchema.parse(offer.data);
  const max = benefit.max_duration_seconds;
  const withinLimit = !max || (duration > 0 && duration <= max);
  const billing: { offer_campaign: string } | { use_credits: true } =
    benefit.campaign &&
    !benefit.blocked &&
    withinLimit &&
    (benefit.mode === "free_generation" ||
      (benefit.remaining ?? 0) >= (media === "image" ? count : 1))
      ? { offer_campaign: benefit.campaign }
      : { use_credits: true };
  const free = "offer_campaign" in billing;
  const quote = {
    can_afford: free || available >= credits,
    workspace_id: workspace,
    media_type: media,
    ...spec,
    available_credits: available,
    credit_price: credits,
    estimated_credits: free ? 0 : credits,
    can_afford_credits: available >= credits,
    free_available: free,
    offer: benefit,
    within_free_duration: withinLimit,
    billing,
    submitted: false,
  };
  const content: { type: "text"; text: string }[] = [
    { type: "text", text: JSON.stringify(quote) },
  ];
  return { structuredContent: quote, content };
}
