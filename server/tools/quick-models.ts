import type { SoldyAPIClient } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import {
  filterQuickModels,
  type QuickQuery,
  querySettings,
} from "./quick-filter.js";
import {
  type ImageIntent,
  modelDescription,
  modelPurpose,
  recommendQuickModel,
} from "./quick-recommendations.js";
import { frameRoute, publicMode, requestedModel } from "./visual-input.js";

export interface ModelParam {
  key: string;
  type: string;
  required?: boolean;
  min_count?: number;
  max_count?: number;
  max_total_files?: number;
  formats?: string[];
  min_dimension?: number;
  max_dimension?: number;
  max_file_size_mb?: number;
  min_duration_sec?: number;
  max_duration_sec?: number;
  values?: string[];
  min?: number;
  max?: number;
  default?: unknown;
  modes?: string[];
  when?: Record<string, string>;
}

type Params = Array<ModelParam | null> | null;

export interface QuickModel<P = ModelParam[]> {
  id: string;
  aliases?: string[];
  label: string;
  provider: string;
  description?: string;
  purpose?: string;
  badge?: string;
  config_version?: number;
  template_id?: string;
  premium?: boolean;
  supports_image_mask?: boolean;
  per_output_request?: boolean;
  modes?: string[] | null;
  params?: P;
  input_profiles?: { mode: string; when?: string; params: P }[];
}

export async function quickModels(
  client: SoldyAPIClient,
  media: "video" | "image",
): Promise<QuickModel[]> {
  // The API resolves published configuration per audience. Never share this across calls.
  const result = await client.get<QuickModel<Params>[]>(
    `/public/${media}/models`,
    media === "video" ? { surface: "quick" } : undefined,
  );
  if (result.code !== 0 || !Array.isArray(result.data))
    throw new Error(formatApiError(result));
  const canonical = new Set(result.data.map((m) => m.id));
  return result.data.map((m) => ({
    ...m,
    aliases: m.aliases?.filter((alias) => !canonical.has(alias)),
    params: settings(m.params, m.provider),
    input_profiles: m.input_profiles?.map((p) => ({
      ...p,
      params: settings(p.params, m.provider),
    })),
  }));
}

function settings(params: Params | undefined, provider: string) {
  return (params ?? []).flatMap((p) => {
    if (!p) return [];
    // Same discrete fallback as Quick's registryDurationOptions and the API validator.
    if (provider === "kling" && p.key === "duration" && !p.values?.length)
      return [{ ...p, values: ["5", "10"] }];
    return [p];
  });
}

export async function queryQuickModels(
  client: SoldyAPIClient,
  query: QuickQuery,
  {
    requireMask = false,
    discoverReferences = false,
    registry,
  }: {
    requireMask?: boolean;
    discoverReferences?: boolean;
    registry?: QuickModel[];
  } = {},
) {
  const entries = registry ?? (await quickModels(client, query.media_type));
  const selected = query.model
    ? entries.filter((m) => m.id === query.model)
    : entries;
  if (query.model && !selected.length)
    throw new Error("Unknown Quick model. Omit model to list available IDs.");
  return filterQuickModels(
    selected,
    query,
    requireMask,
    discoverReferences ? publicMode : undefined,
  );
}

function describe(param: ModelParam, profileMode?: string) {
  const {
    key,
    type,
    required,
    values,
    min,
    max,
    default: initial,
    modes,
    when,
    ...limits
  } = param;
  const unit = key === "duration" ? "s" : "";
  const parts = [key, type];
  if (required) parts.push("required");
  if (values?.length) parts.push(`[${values.join(", ")}]${unit}`);
  else if (min != null && max != null) parts.push(`${min}-${max}${unit}`);
  else if (min != null) parts.push(`min=${min}${unit}`);
  else if (max != null) parts.push(`max=${max}${unit}`);
  if (initial != null) parts.push(`default=${JSON.stringify(initial)}${unit}`);
  if (modes?.length && !(modes.length === 1 && modes[0] === profileMode))
    parts.push(`only=${modes.join(",")}`);
  if (when) parts.push(`when=${JSON.stringify(when)}`);
  for (const [field, value] of Object.entries(limits))
    if (field !== "icon") parts.push(`${field}=${JSON.stringify(value)}`);
  return parts.join(" ");
}

export function modelCatalog(
  query: QuickQuery,
  { models: entries, exclusions }: ReturnType<typeof filterQuickModels>,
  intent?: ImageIntent,
) {
  const media = query.media_type;
  const recommendation = recommendQuickModel(entries, query, intent);
  const settings = querySettings(query);
  const fixedCanvas = [
    "ratio",
    "resolution",
    "image_size",
    "aspect_ratio",
  ].some((key) => settings.has(key));
  // Translate the REST registry key only for the full MCP catalog.
  function publicParams(params: ModelParam[]) {
    if (media === "video") return params;

    return params.map((p) => {
      const { num_images, ...when } = p.when ?? {};
      return {
        ...p,
        ...(p.key === "num_images" && {
          key: "count",
          ...((p.min ?? 1) <= 1 &&
            (!p.values?.length || p.values.includes("1")) && { default: 1 }),
        }),
        ...(num_images !== undefined && {
          when: { ...when, count: num_images },
        }),
      };
    });
  }
  if (media === "image" && exclusions)
    exclusions = exclusions.map(({ id, reasons }) => ({
      id,
      reasons: reasons.map((reason) =>
        reason.replaceAll("num_images", "count"),
      ),
    }));
  const models = entries.map((m) => {
    const supports_image_mask =
      m.supports_image_mask &&
      !fixedCanvas &&
      m.modes?.includes("image_to_image");
    const description = modelDescription(m, intent);
    const purpose = modelPurpose(m, intent, supports_image_mask);
    const profiles = m.input_profiles?.map(({ mode, when, params }) => ({
      mode,
      when,
      params: publicParams(params),
    }));
    const aliases = m.aliases ?? [];
    const operations = m.modes ?? [];
    const frames = [];
    if (
      media === "video" &&
      !query.inputs?.video &&
      !query.inputs?.audio &&
      !query.files?.some((file) => file.kind !== "image")
    ) {
      const count =
        query.files?.length ?? (query.inputs && (query.inputs.image ?? 0));
      for (const roles of [["start_image"], ["start_image", "end_image"]]) {
        if (count !== undefined && count !== roles.length) continue;
        const route = frameRoute(m, roles.length === 2);
        if (route) frames.push({ roles, operation: route.mode });
      }
    }
    return {
      id: m.id,
      ...(aliases.length && { aliases }),
      label: m.label,
      provider: m.provider,
      modes: [...new Set(operations.map(publicMode))],
      ...(media === "video" && { operations }),
      ...(frames.length && { frame_inputs: frames }),
      description,
      ...(purpose && !description.includes(purpose) && { purpose }),
      badge: m.badge,
      config_version: m.config_version,
      template_id: m.template_id,
      premium: m.premium,
      supports_image_mask,
      per_output_request: m.per_output_request,
      // Flattened group params can merge incompatible with/without-media variants.
      ...(profiles?.length
        ? { input_profiles: profiles }
        : { params: publicParams(m.params ?? []) }),
    };
  });
  const preferred = models.findIndex(
    (m) => m.id === recommendation.default_model_id,
  );
  if (preferred > 0) models.unshift(...models.splice(preferred, 1));
  const lines = [
    media === "video"
      ? "Quick video. Use references for text, ordinary references or exact frame inputs listed below. Parameter restrictions refer to Quick operations. Pass requested output seconds as params.duration in create_video. Defaults apply only when unspecified. Match the requested length to a range or discrete choice for the selected mode and reference inputs. Never shorten silently. File duration limits apply to inputs only. Omit duration where it is not listed."
      : "Quick image. Use params.count in get_quote and create_image. Use only quantities supported by the selected mode.",
    "For quotes and generation put model, mode and all supported controls directly in params. Use params.medias or params.input_assets for references. Values in brackets are discrete. Only use a parameter when its mode and conditions match. Account limits may further restrict these model capabilities.",
  ];
  if (recommendation.recommended_model_id)
    lines.push(
      `Recommended: ${recommendation.recommended_model_id}. ${recommendation.recommendation_reason}`,
    );
  if (exclusions)
    lines.push(
      `${models.length} matching ${media} models. These are catalog checks only. Verify individual files and account limits before generation.`,
    );
  else if (!models.length) lines.push(`No ${media} models available.`);
  for (const model of models) {
    lines.push(
      `\n${model.label} (id=${model.id}, provider=${model.provider}) modes: ${model.modes.join(", ")}`,
    );
    if (model.operations)
      lines.push(`Quick operations: ${model.operations.join(", ")}`);
    for (const frame of model.frame_inputs ?? [])
      lines.push(
        `references: ${frame.roles.join(" + ")} -> ${frame.operation}`,
      );
    if (model.aliases) lines.push(`Aliases: ${model.aliases.join(", ")}`);
    if (model.config_version != null)
      lines.push(`Config version ${model.config_version}`);
    if (model.badge) lines.push(`Badge: ${model.badge}`);
    if (model.premium) lines.push("Premium model.");
    lines.push(model.description);
    if (model.purpose) lines.push(`Purpose: ${model.purpose}`);
    if (model.supports_image_mask) lines.push("Supports image mask.");
    if (model.per_output_request) lines.push("One request per output.");
    if ("input_profiles" in model) {
      for (const profile of model.input_profiles) {
        const condition = profile.when ? ` (${profile.when})` : "";
        lines.push(
          `- ${profile.mode}${condition}: ${profile.params.map((p) => describe(p, profile.mode)).join("; ")}`,
        );
      }
    } else {
      lines.push(model.params.map((p) => describe(p)).join("; "));
    }
  }
  for (const excluded of exclusions ?? [])
    lines.push(`Excluded ${excluded.id}: ${excluded.reasons.join("; ")}`);
  const content: { type: "text"; text: string }[] = [
    { type: "text", text: lines.join("\n") },
  ];
  return {
    content,
    structuredContent: {
      media_type: media,
      ...recommendation,
      models,
      ...(exclusions && { exclusions }),
    },
  };
}

// Read one catalog per media type for this request. Never share aliases across workspaces.
export async function requestCatalog(
  client: SoldyAPIClient,
  input: Record<string, unknown>,
  fallback?: "audio",
): Promise<{
  media_type: "image" | "video" | "audio";
  registry: QuickModel[];
}> {
  if (input.media_type && input.type && input.media_type !== input.type)
    throw new Error("Conflicting media types.");
  const type = input.media_type ?? input.type;
  if (type === "audio") return { media_type: type, registry: [] };
  if (type === "image" || type === "video")
    return { media_type: type, registry: await quickModels(client, type) };
  const first = Array.isArray(input.requests) ? input.requests[0] : input;
  const id = requestedModel(first);
  if (typeof id !== "string") throw new Error("Specify media_type or type.");
  const media: ("image" | "video")[] = ["image", "video"];
  const catalogs = await Promise.all(
    media.map(async (media_type) => ({
      media_type,
      registry: await quickModels(client, media_type),
    })),
  );
  const matches = catalogs.filter((c) =>
    c.registry.some((m) => m.id === id || m.aliases?.includes(id)),
  );
  // Discovery can try the workspace audio catalog on a miss. A visual hit
  // must not require audio consent. Quotes still require an explicit audio type.
  if (!matches.length && fallback)
    return { media_type: fallback, registry: [] };
  if (!matches[0] || matches.length !== 1)
    throw new Error("Specify media_type or type for this model.");
  return matches[0];
}
