import { z } from "zod";

import { quickResolution } from "./quick-filter.js";
import type { QuickModel } from "./quick-models.js";

type Visual = "image" | "video";
type Fields = Record<string, unknown>;

// Keep operation-specific limits in Quick. MCP callers select the operation
// through the media roles, or use a concrete Quick mode explicitly.
const referenceModes = new Set([
  "text_to_video",
  "image_to_video",
  "first_frame",
  "keyframes",
  "omni_reference",
]);

export function publicMode(mode: string) {
  return referenceModes.has(mode) ? "references" : mode;
}

export function frameRoute(model: QuickModel, pair: boolean) {
  // Only use published operations. A regular image reference never guarantees
  // an exact frame, even on a model with another, disabled image route.
  const candidates = [pair ? "keyframes" : "first_frame", "image_to_video"];
  // Kling 4.5 Preview's published image route binds image_url to first_frame
  // inside a references profile. Do not infer that from a one-image limit.
  if (!pair && model.id === "kling-4-5-preview") candidates.push("references");
  for (const mode of candidates) {
    if (!model.modes?.includes(mode)) continue;
    const profile = model.input_profiles?.find(
      (p) => p.mode === mode && p.when !== "no_reference_media",
    );
    const params = model.input_profiles?.length
      ? profile?.params
      : model.params;
    const files = params?.filter(
      (p) => p.type === "file" && (!p.modes?.length || p.modes.includes(mode)),
    );
    if (!files?.length) continue;
    const has = (key: string) => files.some((p) => p.key === key);
    const start = has("first_image_url") ? "first_image_url" : "image_url";
    if (!has(start)) continue;
    if (
      mode === "references" &&
      !files.some(
        (p) => p.key === "image_url" && p.required && p.max_count === 1,
      )
    )
      continue;
    if (pair && !has("last_image_url")) continue;
    if (
      files.some(
        (p) =>
          (p.required || p.min_count) &&
          p.key !== start &&
          !(pair && p.key === "last_image_url"),
      )
    )
      continue;
    return { mode, start };
  }
}

const name = z.string().trim().min(1);
export const typeAlias = z.enum(["image", "video", "audio"]).optional();
export const fieldAliases = {
  model_id: name.optional(),
  aspect_ratio: name.optional(),
};

function either(a: unknown, b: unknown, key: string) {
  if (a !== undefined && b !== undefined && a !== b)
    throw new Error(`Conflicting values for ${key}.`);
  return a ?? b;
}

export function requestedModel(input: Fields) {
  const source =
    input.params && typeof input.params === "object" ? input.params : input;
  return "model" in source
    ? source.model
    : "model_id" in source
      ? source.model_id
      : undefined;
}

export function modelFields(registry: QuickModel[], fields: Fields) {
  const { model_id, aspect_ratio, ...rest } = fields;
  function canonical(id: unknown) {
    if (typeof id !== "string" || registry.some((m) => m.id === id)) return id;
    const matches = registry.filter((m) => m.aliases?.includes(id));
    if (matches.length > 1)
      throw new Error("Ambiguous model alias. Use the exact model ID.");
    return matches[0]?.id ?? id;
  }
  const model = either(canonical(rest.model), canonical(model_id), "model");
  if (model !== undefined) rest.model = model;
  const ratio = either(rest.ratio, aspect_ratio, "ratio");
  if (ratio !== undefined) rest.ratio = ratio;
  if (rest.mode === "omni_reference") rest.mode = "references";
  if (rest.mode === "reference")
    throw new Error("Use references for reference media.");
  if (model === "seedance-2.5") {
    if (rest.mode === "t2v") rest.mode = "text_to_video";
    if (rest.mode === "video_extension") rest.mode = "video_extend";
  }
  return rest;
}

const url = z.url({ protocol: /^https?$/ });
export const asset = z.union([
  url,
  z.looseObject({ url, product_urls: z.array(url).max(30).optional() }),
]);
const medias = z
  .array(
    z.strictObject({
      role: z.enum(["image", "video", "audio", "start_image", "end_image"]),
      value: asset,
    }),
  )
  .max(100)
  .describe(
    "Ordered hosted URLs or the reference or confirmed result object returned by upload_material or upload_complete. Never pass bare IDs.",
  );
const imageOptions = {
  quality: name.optional(),
  image_size: name.optional(),
  output_format: name.optional(),
};
const videoOptions = {
  generate_audio: z.boolean().optional(),
  negative_prompt: z.string().optional(),
};

const visualSettings = {
  ...fieldAliases,
  ...imageOptions,
  ...videoOptions,
  model: name.optional(),
  mode: name
    .optional()
    .describe(
      "Use references for video generation (omni_reference is accepted), video_edit for editing or video_extend for extension. In medias use image, video or audio for ordinary references, or start_image with optional end_image for exact frames.",
    ),
  prompt: z.string().optional(),
  project_id: name.optional(),
  ratio: name.optional(),
  resolution: quickResolution,
  duration: z.int().positive().optional(),
  count: z.int().positive().optional(),
  medias: medias.optional(),
  input_assets: z
    .record(name, z.union([asset, z.array(asset)]))
    .optional()
    .describe(
      "Model-specific slots, including image_urls and image_mask_url for masked edits. Use instead of medias.",
    ),
  video_seconds: z.record(name, z.number().positive()).optional(),
};
export const params = z
  .object({
    ...visualSettings,
    watermark: z.boolean().optional(),
  })
  .catchall(z.union([z.string(), z.number(), z.boolean()]))
  .describe(
    "Image or video settings. Put supported model controls directly here, including watermark if available. Keep billing, confirmed and request_id outside params.",
  );
// Local paths are resolved by the stdio upload flow only for single submissions.
const localSlot = z.union([z.string().min(1), asset]);
export const localParams = params.extend({
  input_assets: z
    .record(name, z.union([localSlot, z.array(localSlot)]))
    .optional(),
});
export const indexedRequest = z.strictObject({
  index: z.int().nonnegative(),
  params: params.extend({ count: z.literal(1).optional() }),
});

function references(
  media: Visual,
  data: z.infer<typeof medias>,
  model: QuickModel | undefined,
  fields: Fields,
) {
  if (fields.input_assets !== undefined)
    throw new Error("Use medias or input_assets, not both.");
  const slots = new Map<string, unknown[]>();
  for (const { role, value } of data) {
    if (media === "image" && role !== "image")
      throw new Error("Expected an image reference.");
    const key =
      role === "start_image"
        ? "first_image_url"
        : role === "end_image"
          ? "last_image_url"
          : media === "image"
            ? "image_urls"
            : `${role}_url`;
    const items = slots.get(key) ?? [];
    if (typeof value === "object" && "media_id" in value) {
      // A confirmed upload result has the public ID and the original URL.
      // Keep only the native workspace binding, never the PUT ticket.
      const kind =
        role === "start_image" || role === "end_image" ? "image" : role;
      if (
        typeof value.media_id !== "string" ||
        !/^mlib_[a-zA-Z0-9_-]+$/.test(value.media_id) ||
        value.type !== kind ||
        value.status !== "uploaded" ||
        ("material_id" in value && value.material_id !== value.media_id) ||
        "source_id" in value ||
        "source_type" in value
      )
        throw new Error("Use the confirmed Soldy upload for this media role.");
      items.push({ url: value.url, material_id: value.media_id });
    } else items.push(value);
    slots.set(key, items);
  }
  const first = slots.get("first_image_url");
  const last = slots.get("last_image_url");
  if (first || last) {
    if (
      first?.length !== 1 ||
      (last && last.length !== 1) ||
      slots.size !== (last ? 2 : 1)
    )
      throw new Error(
        "Supply one start frame and optionally one end frame without other references.",
      );
    const route = model && frameRoute(model, !!last);
    if (!route)
      throw new Error(
        last
          ? "This model does not support exact start and end frames."
          : "This model does not support a start frame alone.",
      );
    if (
      fields.mode &&
      fields.mode !== "references" &&
      fields.mode !== route.mode
    )
      throw new Error("Frame roles conflict with the selected mode.");
    fields.mode = route.mode;
    if (route.start !== "first_image_url") {
      slots.delete("first_image_url");
      slots.set(route.start, first);
    }
  }
  fields.input_assets = Object.fromEntries(slots);
}

// Both quote and submission pass the result through their original strict schemas.
export function visualFields(
  media: Visual,
  source: Fields,
  registry: QuickModel[],
  target: "single" | "quote" | "batch",
) {
  const { medias: refs, ...fields } = modelFields(registry, source);
  const model = registry.find((m) => m.id === fields.model);
  if (refs !== undefined) references(media, medias.parse(refs), model, fields);
  if (media === "video" && (!fields.mode || fields.mode === "references")) {
    const slots = new Set(
      Object.entries(fields.input_assets ?? {})
        .filter(([, value]) => !Array.isArray(value) || value.length > 0)
        .map(([key]) => key),
    );
    // Grouped products may use references even for a text-only request.
    if (!slots.size && model?.modes?.includes("text_to_video")) {
      fields.mode = "text_to_video";
    } else if (
      refs === undefined &&
      model &&
      (slots.has("first_image_url") ||
        slots.has("last_image_url") ||
        (slots.has("image_url") && !model.modes?.includes("references")))
    ) {
      // Native input_assets already use Quick slot names. Keep them intact.
      const route = frameRoute(model, slots.has("last_image_url"));
      if (!route || !slots.has(route.start))
        throw new Error("Unsupported frame slots for this model.");
      fields.mode = route.mode;
    } else {
      fields.mode = "references";
    }
  } else if (!fields.mode) {
    fields.mode = Object.keys(fields.input_assets ?? {}).length
      ? "image_to_image"
      : "text_to_image";
  }
  if (target === "batch") {
    if (fields.count !== undefined && fields.count !== 1)
      throw new Error("Each batch item produces one output.");
    delete fields.count;
  }
  if (
    media === "image" &&
    (fields.generate_audio !== undefined ||
      fields.negative_prompt !== undefined ||
      fields.duration !== undefined ||
      fields.video_seconds !== undefined)
  )
    throw new Error("Video-only options are not valid for images.");
  if (fields.image_size !== undefined && fields.resolution !== undefined)
    throw new Error("Supply resolution or image_size, not both.");
  // Only the REST layer groups model-specific scalar controls under parameters.
  const options: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (
      Object.hasOwn(visualSettings, key) &&
      !(key === "quality" && media === "video")
    )
      continue;
    if (
      [
        "parameters",
        "num_images",
        "billing",
        "confirmed",
        "request_id",
        "index",
        "use_credits",
        "offer_campaign",
      ].includes(key)
    )
      throw new Error(`Invalid setting inside params: ${key}`);
    options[key] = value;
    delete fields[key];
  }
  for (const key of Object.keys(
    media === "image" ? imageOptions : videoOptions,
  )) {
    if (fields[key] === undefined || target === "single") continue;
    options[key] = fields[key];
    delete fields[key];
  }
  if (
    media === "image" &&
    target === "single" &&
    fields.resolution !== undefined
  ) {
    options.resolution = fields.resolution;
    delete fields.resolution;
  }
  if (Object.keys(options).length) fields.parameters = options;
  return fields;
}
