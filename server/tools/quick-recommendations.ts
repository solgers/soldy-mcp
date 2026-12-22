import { z } from "zod";
import type { QuickQuery } from "./quick-filter.js";
import type { QuickModel } from "./quick-models.js";

const defaultVideo = "seedance-2.5";

// Editorial preferences only. The live registry owns availability and limits.
export const imageIntent = z.enum([
  "masked_edit",
  "high_resolution",
  "typography",
  "portrait",
  "stylized",
  "multiple_references",
]);

export type ImageIntent = z.infer<typeof imageIntent>;

const preferences: Record<ImageIntent, string[]> = {
  masked_edit: ["nano-banana-3"],
  high_resolution: ["nano-banana-3", "kling-image-4"],
  typography: ["gpt-image-2.5-sunburst", "gpt-image-2"],
  portrait: ["soul-2"],
  stylized: ["midjourney"],
  multiple_references: ["seedream-5.5", "gemini-3-pro-image", "nano-banana-3"],
};

// Published descriptions are capability summaries. Keep the routing advice
// separate so agents can shortlist models without reading every parameter.
function controls(model: QuickModel) {
  return model.input_profiles?.flatMap((p) => p.params) ?? model.params ?? [];
}

export function modelDescription(model: QuickModel, intent?: ImageIntent) {
  const modes = model.modes ?? [];
  if (
    intent === "masked_edit" &&
    model.supports_image_mask &&
    modes.includes("image_to_image")
  )
    return "Masked image editing preserves the original dimensions and aspect ratio.";
  const description = model.description?.trim();
  const control = (key: string) => controls(model).find((p) => p.key === key);
  if (
    model.id === "kling-image-4" &&
    control("ratio")?.values?.includes("auto") &&
    !description?.toLowerCase().includes("automatic aspect ratio")
  )
    return description
      ? `${description} Supports automatic aspect ratio.`
      : "Image generation with automatic aspect ratio.";
  if (description) return description;

  switch (model.id) {
    case defaultVideo:
    case "seedance-2.5-flash":
    case "seedance-2.6":
    case "seedance-2.6-flash":
      if (modes.includes("video_edit") && modes.includes("video_extend"))
        return control("draft")
          ? "Video generation, editing and extension with optional draft previews."
          : "Video generation, editing and extension.";
      if (modes.includes("video_edit"))
        return "Video editing from existing footage.";
      if (modes.includes("video_extend"))
        return "Video continuation from an existing clip.";
      break;
    case "seedance-2.0":
      return "Short video generation with control over shot composition.";
    case "seedance-2.0-fast":
      return "Fast video variations for comparing camera movements.";
    case "seedance-2.0-mini":
      return "Short video concept studies.";
    case "magi-2":
      if (control("generate_audio"))
        return control("audio_url")
          ? "Video generation with sound synthesis and audio references."
          : "Video generation with sound synthesis.";
      break;
    case "kling-2.6":
      if (control("negative_prompt"))
        return "Video generation with negative prompting.";
      break;
    case "minimax-h3":
      if (modes.includes("keyframes"))
        return "Video generation with optional start and end frames.";
      break;
    case "kling-4":
      if (modes.includes("video_edit"))
        return "Video editing with a source clip.";
      break;
  }

  // Reference groups have generated IDs. Use their actual duration options.
  if (
    model.provider === "quick" &&
    model.input_profiles?.length &&
    modes.includes("references")
  ) {
    const limits = model.input_profiles.map(({ params }) => {
      const duration = params.find((p) => p.key === "duration");
      return duration?.max ?? Math.max(...(duration?.values ?? []).map(Number));
    });
    const [longest] = limits;
    if (
      longest > 30 &&
      Number.isFinite(longest) &&
      limits.every((limit) => limit === longest)
    )
      return `Generates continuous shots of up to ${longest} seconds.`;
  }
  const label = model.label || model.id;
  return modes.length
    ? `${label} supports ${modes.map((m) => m.replaceAll("_", " ")).join(", ")}.`
    : `Generation with ${label}.`;
}

// Use mode-aware advice for known specialists. Other models can publish a
// general use case without changing the recommendation order.
export function modelPurpose(
  model: QuickModel,
  intent: ImageIntent | undefined,
  mask: boolean | undefined,
) {
  const modes = model.modes ?? [];
  const published = model.purpose?.trim();
  if (
    model.id === "magi-2" &&
    !controls(model).some((p) => p.key === "generate_audio")
  )
    return undefined;
  if (published) return published;
  switch (model.id) {
    case "nano-banana-3": {
      const high = intent !== "masked_edit" && highestTier(model) >= 4;
      if (mask && high && !intent)
        return "Choose for high-resolution detail or local edits with a mask.";
      if (high)
        return "Choose for high-resolution product shots and fine details.";
      if (mask) return "Choose to change only a selected area of an image.";
      break;
    }
    case "gpt-image-2.5-sunburst":
      return "Choose for dense text, packaging labels or interface mockups.";
    case "midjourney":
      return "Choose for stylized concept art and anime.";
    case "soul-2":
      return "Choose for photorealistic portraits and fashion editorials.";
    case "seedream-5.5":
      if (
        modes.includes("image_to_image") &&
        controls(model).some(
          (p) => p.key === "image_urls" && (p.max_count ?? 0) > 1,
        )
      )
        return "Choose to combine subjects from several images into a single composition.";
      break;
    case defaultVideo:
      return "Default for video when the user has no model preference and the settings fit.";
    case "seedance-2.0":
      if (highestTier(model) === 4)
        return "Choose for short 4K shots when output resolution is the priority.";
      break;
    case "magi-2":
      return "Choose when the scene needs sound generated alongside the action.";
  }
}

const intentReasons: Record<Exclude<ImageIntent, "high_resolution">, string> = {
  masked_edit: "Supports a mask to edit only the selected area.",
  typography: "Suited to text and typography in the layout.",
  portrait: "Suited to portrait imagery.",
  stylized: "Suited to stylized artwork.",
  multiple_references: "Combines multiple image references.",
};

interface Recommendation {
  default_model_id?: string;
  recommended_model_id?: string;
  recommendation_reason?: string;
}

function highestTier(model: QuickModel) {
  let highest = 0;
  for (const p of controls(model)) {
    if (p.key !== "resolution" && p.key !== "image_size") continue;
    for (const option of p.values ?? []) {
      const tier = /^(\d+(?:\.\d+)?)k$/i.exec(option);
      if (tier) highest = Math.max(highest, Number(tier[1]));
    }
  }
  return highest;
}

export function recommendQuickModel(
  models: QuickModel[],
  query: QuickQuery,
  intent?: ImageIntent,
): Recommendation {
  const byId = new Map(models.map((m) => [m.id, m]));
  const video = query.media_type === "video";
  const preferred = video ? byId.get(defaultVideo) : undefined;
  const defaults = preferred ? { default_model_id: preferred.id } : {};
  const pick = (model: QuickModel, reason: string) => ({
    ...defaults,
    recommended_model_id: model.id,
    recommendation_reason: reason,
  });

  if (!models.length) return {};
  if (query.model) {
    const named = byId.get(query.model);
    return named ? pick(named, "The requested model matches the filters.") : {};
  }
  if (preferred)
    return pick(preferred, "The default video model matches the filters.");

  if (!video) {
    const resolution =
      query.resolution ??
      query.parameters?.resolution ??
      query.parameters?.image_size;
    const goal =
      intent ??
      (/^[48]k$/i.test(String(resolution)) ? "high_resolution" : undefined);
    if (goal) {
      let candidates = models;
      let highest = 0;
      if (goal === "high_resolution" && resolution === undefined) {
        // Compare only K labels, never inferred pixel equivalents.
        highest = Math.max(...models.map(highestTier));
        if (!highest) return {};
        candidates = models.filter((m) => highestTier(m) === highest);
      }
      const match =
        preferences[goal]
          .map((id) => candidates.find((m) => m.id === id))
          .find(Boolean) ??
        (candidates.length === 1 ? candidates[0] : undefined);
      if (goal === "high_resolution") {
        if (!match) return {};
        return pick(
          match,
          resolution === undefined
            ? `The catalog lists up to ${highest}K for this setup.`
            : `Supports the requested ${resolution} output.`,
        );
      }
      if (match && preferences[goal].includes(match.id))
        return pick(match, intentReasons[goal]);
    }
  }
  if (models.length === 1)
    return pick(models[0], "Only this model matches the current filters.");
  return {};
}
