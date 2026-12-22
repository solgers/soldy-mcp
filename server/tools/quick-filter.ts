import { z } from "zod";
import type { ModelParam, QuickModel } from "./quick-models.js";

const mediaKinds: (keyof NonNullable<QuickQuery["inputs"]>)[] = [
  "image",
  "video",
  "audio",
];
const count = z.number().int().nonnegative().optional();
const choice = z.string().trim().min(1).optional();
export const quickResolution = z
  .union([z.string().trim().min(1), z.number().int().positive()])
  .optional()
  .describe("Requested output resolution as a model label or pixel height.");
export const quickQuery = z.strictObject({
  media_type: z.enum(["image", "video"]),
  model: choice.describe("Exact Quick model ID. Omit to compare models."),
  mode: choice.describe("Exact mode ID if specified."),
  duration: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Requested output seconds, independent of reference clip lengths.",
    ),
  ratio: choice.describe("Requested aspect ratio, e.g. 9:16."),
  resolution: quickResolution,
  inputs: z
    .strictObject({ image: count, video: count, audio: count })
    .optional()
    .describe(
      "Counts of available reference files by kind. Missing kinds count as zero. Use {} for text alone. Omit if unknown.",
    ),
  files: z
    .array(
      z.strictObject({
        kind: z.enum(["image", "video", "audio"]),
        duration: z.number().positive().optional(),
        size_mb: z.number().positive().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        format: choice,
      }),
    )
    .max(100)
    .optional()
    .describe(
      "Optional complete reference list with known per-file limits. Omit inputs or provide matching counts. Exclude masks.",
    ),
  parameters: z
    .record(z.string().min(1), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe(
      "Other explicit registry settings such as generate_audio. Named filters take precedence.",
    ),
});
export type QuickQuery = z.infer<typeof quickQuery>;

function defaultValue(p: ModelParam) {
  if (p.default != null) return p.default;
  if (p.type === "enum") return p.values?.[0];
  if (p.type === "bool") return false;
  if (p.type === "int" || p.type === "number") return p.min ?? 0;
}

// Only pixel-height labels are interchangeable. Preserve exact catalog values
// for named options and never guess a conversion between pixels and K labels.
function resolutionValue(p: ModelParam, raw: unknown) {
  if (typeof raw !== "number" && typeof raw !== "string") return raw;
  const label = String(raw).trim();
  const pixels = /^([1-9]\d*)p?$/i.exec(label)?.[1];
  if (p.type === "int" || p.type === "number")
    return pixels && Number.isSafeInteger(Number(pixels))
      ? Number(pixels)
      : label;
  if (p.values?.includes(label)) return label;
  if (/^\d+(?:\.\d+)?k$/i.test(label))
    return (
      p.values?.find((v) => v.toLowerCase() === label.toLowerCase()) ?? label
    );
  return (
    p.values?.find((v) =>
      pixels
        ? v.replace(/p$/i, "") === pixels
        : v.toLowerCase() === label.toLowerCase(),
    ) ?? label
  );
}

// GPT Image uses one fixed canvas instead of independent size and aspect
// controls. Only the published 1K presets have a known equivalent.
const gptCanvases = new Map([
  ["1:1", "square"],
  ["3:4", "portrait_3_4"],
  ["9:16", "portrait_9_16"],
  ["4:3", "landscape_4_3"],
  ["16:9", "landscape_16_9"],
]);

function gptCanvas(controls: Map<string, unknown>, size: ModelParam) {
  const ratio = controls.get("ratio");
  const requested = controls.get("image_size");
  const resolution = controls.get("resolution");
  const canvas =
    ratio === undefined ? size.default : gptCanvases.get(String(ratio));
  if (typeof canvas !== "string" || !size.values?.includes(canvas)) return;
  if (resolution !== undefined && !/^1k$/i.test(String(resolution))) return;
  if (requested !== undefined && !/^1k$/i.test(String(requested))) {
    if (
      ratio === undefined ||
      (requested !== canvas &&
        !(canvas === "square" && requested === "square_hd"))
    )
      return;
    controls.delete("ratio");
    return;
  }
  if (
    ratio === undefined &&
    resolution === undefined &&
    requested === undefined
  )
    return;
  controls.delete("resolution");
  controls.delete("ratio");
  controls.set("image_size", canvas);
}

// Match Quick's native controls before applying conditional parameters.
export function profileSettings(
  params: ModelParam[],
  mode: string,
  settings: Map<string, unknown>,
  image: boolean,
  model: string,
) {
  const controls = new Map(settings);
  const available = (key: string) =>
    params.some(
      (p) => p.key === key && (!p.modes?.length || p.modes.includes(mode)),
    );
  if (image) {
    const size = params.find(
      (p) =>
        p.key === "image_size" && (!p.modes?.length || p.modes.includes(mode)),
    );
    if (size && !available("resolution")) {
      if (
        !available("ratio") &&
        (model === "gpt-image-2" || model === "gpt-image-2.5-sunburst")
      )
        gptCanvas(controls, size);
      if (controls.has("resolution") && !controls.has("image_size")) {
        controls.set("image_size", controls.get("resolution"));
        controls.delete("resolution");
      }
    } else if (
      !size &&
      available("resolution") &&
      controls.has("image_size") &&
      !controls.has("resolution")
    ) {
      controls.set("resolution", controls.get("image_size"));
      controls.delete("image_size");
    }
  }
  if (
    controls.get("draft") === true &&
    available("draft") &&
    !controls.has("resolution")
  )
    controls.set("resolution", "480p");
  // A missing or inactive quantity control means one output. Evaluate when
  // against the same mode, settings and normalized resolution as the filter.
  if (
    image &&
    controls.get("num_images") === 1 &&
    !activeParameters(params, mode, controls).active.some(
      (param) => param.key === "num_images",
    )
  )
    controls.delete("num_images");
  return controls;
}

export function activeParameters(
  params: ModelParam[],
  mode: string,
  settings: Map<string, unknown>,
) {
  const scoped = params.filter(
    (p) => p && (!p.modes?.length || p.modes.includes(mode)),
  );
  const values = new Map<string, unknown>(
    scoped.map((p) => [p.key, defaultValue(p)]),
  );
  for (const [key, value] of settings) values.set(key, value);
  const enabled = (p: ModelParam) =>
    Object.entries(p.when ?? {}).every(
      ([key, expected]) => String(values.get(key)) === expected,
    );
  for (const key of ["resolution", "image_size"]) {
    const resolution = scoped.find((p) => p.key === key && enabled(p));
    if (resolution && settings.has(key))
      values.set(key, resolutionValue(resolution, settings.get(key)));
  }
  return { active: scoped.filter(enabled), values };
}

export function videoResolution(
  params: ModelParam[],
  mode: string,
  settings: Record<string, unknown>,
) {
  const { active, values } = activeParameters(
    params,
    mode,
    new Map(Object.entries(settings)),
  );
  const control = active.find((p) => p.key === "resolution");
  const value = values.get("resolution");
  const reason = control ? settingMismatch(control, value) : "unavailable";
  if (reason || (typeof value !== "number" && typeof value !== "string"))
    throw new Error(`Quick resolution ${reason ?? "invalid"} for ${mode}.`);
  return value;
}

function settingMismatch(p: ModelParam, value: unknown) {
  if (p.type === "file") return "use inputs for file counts";
  if (p.type === "int" && !Number.isInteger(value))
    return "requires an integer";
  if (p.type === "number" && typeof value !== "number")
    return "requires a number";
  if (p.type === "bool" && typeof value !== "boolean")
    return "requires a boolean";
  if (p.type === "string" && typeof value !== "string") return "requires text";
  if (p.values?.length && !p.values.includes(String(value)))
    return `allowed: ${p.values.join(", ")}`;
  if (typeof value === "number") {
    if (p.min != null && value < p.min) return `minimum ${p.min}`;
    if (p.max != null && value > p.max) return `maximum ${p.max}`;
  }
}

export function slotMax(p: ModelParam, provider: string, mode: string) {
  if (p.max_count) return p.max_count;
  // Quick omits max_count on legacy single-image slots (effectiveSlotMaxCount).
  if (
    p.key === "first_image_url" ||
    p.key === "last_image_url" ||
    (p.key === "image_url" &&
      (provider === "kling" ||
        (provider === "minimax" && mode === "image_to_video")))
  )
    return 1;
  return Infinity;
}

function fileMismatch(
  files: ModelParam[],
  inputs: NonNullable<QuickQuery["inputs"]>,
  provider: string,
  mode: string,
) {
  const total = (inputs.image ?? 0) + (inputs.video ?? 0) + (inputs.audio ?? 0);
  // Some native reference modes require media even when individual slots are optional.
  if (mode === "references") {
    if (provider === "seedance" && !total) return "requires reference media";
    if (provider === "minimax" && !inputs.image && !inputs.video)
      return "requires an image or video";
  }
  for (const file of files) {
    if (file.max_total_files && total > file.max_total_files)
      return `inputs maximum ${file.max_total_files} total files`;
  }
  // Allocate the requested count across slots of the same kind (e.g. first and last frames).
  for (const kind of mediaKinds) {
    const amount = inputs[kind] ?? 0;
    let min = 0;
    let max = 0;
    for (const slot of files) {
      if (!slot.key.includes(kind)) continue;
      min += Math.max(slot.min_count ?? 0, slot.required ? 1 : 0);
      max += slotMax(slot, provider, mode);
    }
    if (amount < min) return `inputs.${kind} minimum ${min}`;
    if (amount > max) return `inputs.${kind} maximum ${max}`;
  }
}

function acceptsFile(
  p: ModelParam,
  file: NonNullable<QuickQuery["files"]>[number],
) {
  if (
    file.duration &&
    ((p.min_duration_sec && file.duration < p.min_duration_sec) ||
      (p.max_duration_sec && file.duration > p.max_duration_sec))
  )
    return false;
  if (file.size_mb && p.max_file_size_mb && file.size_mb > p.max_file_size_mb)
    return false;
  for (const n of [file.width, file.height]) {
    if (
      n &&
      ((p.min_dimension && n < p.min_dimension) ||
        (p.max_dimension && n > p.max_dimension))
    )
      return false;
  }
  const normalize = (v: string) => v.toLowerCase().replace(/^jpeg$/, "jpg");
  const format = file.format;
  return (
    !format ||
    !p.formats?.length ||
    p.formats.some((v) => normalize(v) === normalize(format))
  );
}

export function querySettings({
  parameters,
  duration,
  ratio,
  resolution,
}: QuickQuery) {
  const settings = new Map<string, unknown>(Object.entries(parameters ?? {}));
  if (duration != null) settings.set("duration", duration);
  if (ratio) settings.set("ratio", ratio);
  if (resolution !== undefined) settings.set("resolution", resolution);
  return settings;
}

// All requested controls must coexist in one mode and reference profile.
export function filterQuickModels(
  entries: QuickModel[],
  query: QuickQuery,
  requireMask = false,
  discoveryMode?: (mode: string) => string,
) {
  const { mode, files } = query;
  let inputs = query.inputs;
  if (files) {
    const counts = { image: 0, video: 0, audio: 0 };
    for (const file of files) counts[file.kind]++;
    if (
      inputs &&
      mediaKinds.some((kind) => counts[kind] !== (query.inputs?.[kind] ?? 0))
    )
      throw new Error("Reference counts do not match files.");
    inputs = counts;
  }
  const settings = querySettings(query);
  if (!mode && !inputs && !settings.size && !requireMask)
    return { models: entries };

  const maskConflict =
    requireMask &&
    ["ratio", "resolution", "image_size", "aspect_ratio"].some((key) =>
      settings.has(key),
    );

  const condition =
    inputs &&
    (Object.values(inputs).some((n) => n && n > 0)
      ? "has_reference_media"
      : "no_reference_media");
  const models: QuickModel[] = [];
  const exclusions: { id: string; reasons: string[] }[] = [];
  for (const entry of entries) {
    const reasons = new Set<string>();
    if (requireMask) {
      if (
        !entry.supports_image_mask ||
        !entry.modes?.includes("image_to_image")
      )
        reasons.add("Image mask editing unavailable");
      if (mode && mode !== "image_to_image")
        reasons.add("Mask editing requires image_to_image");
      if (inputs && !inputs.image)
        reasons.add("Mask editing requires a base image");
      if (maskConflict)
        reasons.add("Mask editing preserves the base size and ratio");
      if (reasons.size) {
        exclusions.push({ id: entry.id, reasons: [...reasons] });
        continue;
      }
    }
    const profiles = entry.input_profiles?.length
      ? entry.input_profiles
      : (entry.modes ?? []).map((mode) => ({
          mode,
          params: entry.params,
          when: undefined,
        }));
    const matches = profiles.flatMap((profile) => {
      if (
        !entry.modes?.includes(profile.mode) ||
        (requireMask && profile.mode !== "image_to_image") ||
        (mode && mode !== (discoveryMode?.(profile.mode) ?? profile.mode))
      )
        return [];
      if (condition && profile.when && condition !== profile.when) return [];
      const controls = profileSettings(
        profile.params ?? [],
        profile.mode,
        settings,
        query.media_type === "image",
        entry.id,
      );
      const { active, values } = activeParameters(
        profile.params ?? [],
        profile.mode,
        controls,
      );
      const label = [profile.mode, profile.when].filter(Boolean).join("/");
      const magi = (entry.template_id ?? entry.id) === "magi-2";
      if (
        controls.get("draft") === true &&
        (entry.id !== "seedance-2.5" || values.get("resolution") !== "480p")
      ) {
        reasons.add(`${label}: draft requires Seedance 2.5 at 480p`);
        return [];
      }
      if (
        magi &&
        ["keyframes", "image_to_video"].includes(profile.mode) &&
        values.get("ratio") === "21:9"
      ) {
        reasons.add(`${label}: 21:9 unavailable for frame inputs`);
        return [];
      }
      if (
        magi &&
        profile.mode === "references" &&
        condition === "no_reference_media"
      ) {
        reasons.add(`${label}: requires reference media`);
        return [];
      }
      for (const key of controls.keys()) {
        const p = active.find((p) => p.key === key);
        const reason = p ? settingMismatch(p, values.get(key)) : "unavailable";
        if (reason) {
          reasons.add(`${label}: ${key} ${reason}`);
          return [];
        }
      }
      if (inputs) {
        const reason = fileMismatch(
          active.filter((p) => p.type === "file"),
          inputs,
          entry.provider,
          profile.mode,
        );
        if (reason) {
          reasons.add(`${label}: ${reason}`);
          return [];
        }
      }
      for (const file of files ?? []) {
        if (
          !active.some(
            (p) =>
              p.type === "file" &&
              p.key.includes(file.kind) &&
              acceptsFile(p, file),
          )
        ) {
          reasons.add(`${label}: ${file.kind} file outside slot limits`);
          return [];
        }
      }
      return [
        {
          ...profile,
          params: active.map((p) =>
            controls.get("draft") === true && p.key === "resolution"
              ? { ...p, values: ["480p"], default: "480p" }
              : p,
          ),
        },
      ];
    });
    if (!matches.length) {
      if (!reasons.size)
        reasons.add(
          mode && !entry.modes?.includes(mode)
            ? `mode ${mode} unavailable`
            : "No matching input profile",
        );
      exclusions.push({ id: entry.id, reasons: [...reasons] });
      continue;
    }
    const modes = [...new Set(matches.map((p) => p.mode))];
    if (entry.input_profiles?.length)
      models.push({ ...entry, modes, input_profiles: matches });
    else
      models.push({
        ...entry,
        modes,
        params: [...new Set(matches.flatMap((p) => p.params))].map((p) =>
          p.modes?.length
            ? { ...p, modes: p.modes.filter((m) => modes.includes(m)) }
            : p,
        ),
      });
  }
  return { models, exclusions };
}
