import { z } from "zod";
import { asset, media } from "../assets/materials.js";
import { RATIO_OPTIONS, RESOLUTION_OPTIONS } from "./choices.js";

// A product or presenter occupies one slot but a published sample can
// reference multiple views of that same item.
export const marketingAsset = asset.extend({
  additional_urls: z.array(media).optional(),
});

function replacement(label: string) {
  return marketingAsset
    .extend({
      name: marketingAsset.shape.name.default(label),
      url: media,
    })
    .optional();
}

export const marketingReplacements = z.object({
  replacement_product: replacement("Product").describe(
    "For a product change, pass the new product reference here with the complete previous configuration, including old products, presenters and edited text. Include replacement_presenter in the same call when changing both. Updates the slot and prompt references together.",
  ),
  replacement_presenter: replacement("Avatar").describe(
    "When changing the presenter in an existing draft, pass the saved Avatar reference from create_avatar or get_avatars here together with the complete previous configuration (including its old presenters, product and edited text). Updates the Avatar slot and prompt mentions atomically.",
  ),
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
      "Selected library product. For new product photos use create_product first and pass its reference including id, url and additional_urls. Existing drafts and template samples may contain URL-only references. Follow references/material.md for attachment uploads. Omit only to use the template product; [] explicitly clears the slot.",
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
  user_request: z
    .string()
    .max(5000)
    .default("")
    .describe(
      "Explicit additional creative instructions from the user. Do not restate a generic request to make an ad or invent requirements.",
    ),
  shot_plan: z
    .string()
    .max(5000)
    .optional()
    .describe(
      "Omit to use the selected template prompt and automatically substitute its material references. Supply only an existing edited draft or a user-requested custom prompt; never invent a shot plan just because the user supplied a product. An explicit empty string preserves a cleared draft.",
    ),
  settings: z
    .object(marketingSettings)
    .partial()
    .optional()
    .describe(
      "Only explicit user overrides or settings from an existing draft. Omit unspecified fields to inherit the selected template model, ratio, resolution and duration.",
    ),
};

export const marketingDraftInputs = z.object({
  ...marketingInputs,
  duration_policy: marketingDurationPolicy.optional(),
});
export const marketingPickerPage = marketingDraftInputs.extend({
  page: z.number().int().min(1),
  category: z.enum(["all", "ugc", "commercial"]).default("all"),
});
