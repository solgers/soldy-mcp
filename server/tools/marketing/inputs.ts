import { z } from "zod";
import { asset, media } from "../assets/materials.js";
import { RATIO_OPTIONS, RESOLUTION_OPTIONS } from "./choices.js";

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
    .array(asset)
    .max(1)
    .default([])
    .describe("One selected product image; selecting another replaces it."),
  presenters: z
    .array(asset)
    .max(1)
    .default([])
    .describe("One selected presenter image; selecting another replaces it."),
  available_presenters: z
    .array(asset.extend({ url: media }))
    .max(20)
    .default([])
    .describe("Optional actual choices from the connected avatar catalog."),
  hook: selection.optional(),
  user_request: z.string().max(5000).default(""),
  shot_plan: z.string().max(5000).default(""),
  settings: z.object(marketingSettings).partial().optional(),
};
