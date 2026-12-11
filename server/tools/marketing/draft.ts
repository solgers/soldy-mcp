import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { PARAM_DEFAULTS, RATIO_OPTIONS } from "./choices.js";
import { acceptsHook, selectedDurationRange } from "./hooks.js";
import type { marketingDraftInputs } from "./inputs.js";
import type { readMarketingModels } from "./models.js";
import { marketingTemplatePrompt, replaceDraftPresenter } from "./prompt.js";
import type { PlannedTemplate } from "./register.js";

export function marketingDraft(
  preset: PlannedTemplate | undefined,
  input: z.infer<typeof marketingDraftInputs>,
  models: Awaited<ReturnType<typeof readMarketingModels>>,
  canUpload: boolean,
  replacementPresenter?: NonNullable<typeof input.presenters>[number],
) {
  if (!preset?.module)
    throw new Error(
      "Selected published Marketing template is unavailable. Refresh the catalog.",
    );
  const hook = input.hook;
  const hookMismatch = Boolean(hook && !acceptsHook(preset, hook.id));
  const range = hookMismatch
    ? (preset.duration_range_with_hook ?? preset.duration_range)
    : selectedDurationRange(preset, hook?.id);
  const defaults = preset.defaults;
  const requested = input.settings?.model;
  const presetModel = models.find(
    (m) => m.value === defaults?.model || m.id === defaults?.model,
  );
  const model = requested
    ? models.find((m) => m.id === requested || m.value === requested)
    : (presetModel ?? models[0]);
  if (!model)
    throw Error(
      "The selected Marketing model is unavailable on this connection.",
    );
  const preferredResolution = (
    input.settings?.resolution ??
    defaults?.resolution ??
    PARAM_DEFAULTS.resolution
  ).toLowerCase();
  if (
    input.settings?.resolution &&
    !model.resolutions.includes(preferredResolution)
  )
    throw Error(`${model.name} supports ${model.resolutions.join(", ")}.`);
  const resolution = model.resolutions.includes(preferredResolution)
    ? preferredResolution
    : model.resolutions[0];
  const minDuration = Math.ceil(range.minSeconds);
  const maxDuration = Math.floor(range.maxSeconds);
  if (minDuration > maxDuration)
    throw new Error("The selected template has no valid duration.");
  const requestedDuration = input.settings?.duration;
  const duration = Math.min(
    maxDuration,
    Math.max(
      minDuration,
      requestedDuration ?? defaults?.duration ?? PARAM_DEFAULTS.duration,
    ),
  );
  const durationAdjustment =
    requestedDuration !== undefined && requestedDuration !== duration
      ? { requested_seconds: requestedDuration, adjusted_seconds: duration }
      : undefined;
  if (durationAdjustment && input.duration_policy !== "adjust")
    throw new Error(
      `The requested duration of ${durationAdjustment.requested_seconds} seconds is outside the ${minDuration}–${maxDuration} seconds supported by ${preset.name} with the current selection. Choose another template or change the requested duration.`,
    );
  const products = input.products ?? preset.example?.products ?? [];
  const presenters = input.presenters ?? preset.example?.presenters ?? [];
  const configuration = {
    marketing_template_id: preset.marketing_template_id,
    module: preset.module,
    template_name: preset.name,
    products,
    presenters,
    ...(hook ? { hook } : {}),
    user_request: input.user_request,
    shot_plan:
      input.shot_plan ??
      marketingTemplatePrompt(preset.example, products, presenters),
    settings: {
      model: model.value,
      ratio: input.settings?.ratio ?? defaults?.ratio ?? PARAM_DEFAULTS.ratio,
      resolution,
      duration,
    },
  };
  if (replacementPresenter?.url) {
    replaceDraftPresenter(configuration, replacementPresenter);
  }
  return {
    view_id: randomUUID(),
    mode: "marketing",
    can_upload: canUpload,
    can_browse_materials: true,
    can_generate: true,
    configuration,
    inherited_fields: [
      ...(input.products === undefined ? ["products"] : []),
      ...(input.presenters === undefined && !replacementPresenter
        ? ["presenters"]
        : []),
      ...(input.shot_plan === undefined ? ["shot_plan"] : []),
      ...["model", "ratio", "resolution", "duration"]
        .filter((key) => !Object.keys(input.settings ?? {}).includes(key))
        .map((key) => `settings.${key}`),
    ],
    hook_preset_mismatch: hookMismatch,
    duration_policy: input.duration_policy,
    duration_adjustment: durationAdjustment,
    requires_avatar: preset.requires_avatar,
    hook_capable: preset.hook_capable,
    can_browse_hooks: true,
    duration_range_without_hook: preset.duration_range,
    preview_url: preset.preview_url,
    poster_url: preset.poster_url,
    duration_range: range,
    ratios: RATIO_OPTIONS,
    resolutions: model.resolutions,
    models,
    available_presenters: input.available_presenters,
  };
}
