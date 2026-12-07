import { z } from "zod";
import { asset, media } from "../assets/materials.js";
import { RATIO_OPTIONS, RESOLUTION_OPTIONS } from "./choices.js";

// A product or presenter occupies one slot but a published sample can
// reference multiple views of that same item.
export const marketingAsset = asset.extend({
  additional_urls: z.array(media).optional(),
});

export const marketingSettings = {
  model: z.string().min(1).max(180),
  ratio: z.enum(RATIO_OPTIONS),
  resolution: z.enum(RESOLUTION_OPTIONS),
  duration: z.number().int().positive(),
};
export const marketingDurationPolicy = z.enum(["adjust", "required"]);
const selection = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  display_prompt: z.string().max(10000).optional(),
});
export const marketingInputs = {
  products: z
    .array(marketingAsset)
    .max(1)
    .optional()
    .describe(
      "Selected product. Omit when opening a Marketing template to use its product, or pass [] to keep the slot empty.",
    ),
  presenters: z
    .array(marketingAsset)
    .max(1)
    .optional()
    .describe(
      "Selected presenter. Omit when opening a Marketing template to use its presenter, or pass [] to keep the slot empty.",
    ),
  available_presenters: z
    .array(asset.extend({ url: media }))
    .max(20)
    .default([])
    .describe("Optional actual choices from the connected avatar catalog."),
  hook: selection.optional(),
  user_request: z.string().max(5000).default(""),
  shot_plan: z.string().max(5000).optional(),
  settings: z.object(marketingSettings).partial().optional(),
};
