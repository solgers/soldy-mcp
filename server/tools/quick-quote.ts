import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import {
  activeParameters,
  profileSettings,
  querySettings,
  quickQuery,
} from "./quick-filter.js";
import { queryQuickModels } from "./quick-models.js";

const url = z.url({ protocol: /^https?$/ });
const asset = z.union([
  url,
  z.object({ url, product_urls: z.array(url).max(30).optional() }),
]);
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

export async function quoteQuick(
  client: SoldyAPIClient,
  query: z.infer<typeof quoteQuery>,
) {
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
    if (key !== "image_mask_url") inputs[kind] += items.length;
    assets[key] = items.flatMap((item) =>
      typeof item === "string"
        ? [item]
        : [...new Set([item.url, ...(item.product_urls ?? [])])],
    );
  }
  if (
    Object.keys(video_seconds).some(
      (key) => !key.includes("video") || !Object.hasOwn(assets, key),
    )
  )
    throw new Error("Each video duration must match a supplied video slot.");
  const result = await queryQuickModels(client, {
    media_type: media,
    model,
    mode,
    inputs,
    ...settings,
  });
  const entry = result.models[0];
  if (!entry)
    throw new Error(
      result.exclusions?.[0]?.reasons.join(", ") ||
        "No compatible Quick configuration.",
    );
  const params = entry.input_profiles?.[0]?.params ?? entry.params ?? [];
  for (const key of Object.keys(assets)) {
    if (
      key === "image_mask_url" &&
      entry.supports_image_mask &&
      mode === "image_to_image"
    )
      continue;
    if (!params.some((p) => p.key === key && p.type === "file"))
      throw new Error(`Unsupported slot: ${key}`);
  }
  const controls = querySettings(query);
  const selected = profileSettings(params, mode, controls, media === "image");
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
    client.availableCredits(),
    client.getDefaultWorkspaceId(),
  ]);
  if (price.code !== 0) throw new Error(formatApiError(price));
  if (offer.code !== 0) throw new Error(formatApiError(offer));
  const credits = z.number().int().nonnegative().parse(price.data);
  const benefit = offerSchema.parse(offer.data);
  const max = benefit.max_duration_seconds;
  const withinLimit = !max || (duration > 0 && duration <= max);
  const free =
    !!benefit.campaign &&
    !benefit.blocked &&
    withinLimit &&
    (benefit.mode === "free_generation" ||
      (benefit.remaining ?? 0) >= (media === "image" ? count : 1));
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
    billing: free
      ? { offer_campaign: benefit.campaign }
      : { use_credits: true },
    submitted: false,
  };
  const content: { type: "text"; text: string }[] = [
    { type: "text", text: JSON.stringify(quote) },
  ];
  return { structuredContent: quote, content };
}
