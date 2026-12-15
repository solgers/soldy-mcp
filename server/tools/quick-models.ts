import type { SoldyAPIClient } from "../api/client.js";
import { formatApiError } from "../api/errors.js";
import { filterQuickModels, type QuickQuery } from "./quick-filter.js";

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
  label: string;
  provider: string;
  description?: string;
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
  return result.data.map((m) => ({
    ...m,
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
) {
  const entries = await quickModels(client, query.media_type);
  const selected = query.model
    ? entries.filter((m) => m.id === query.model)
    : entries;
  if (query.model && !selected.length)
    throw new Error("Unknown Quick model. Omit model to list available IDs.");
  return filterQuickModels(selected, query);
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
  media: "video" | "image",
  { models: entries, exclusions }: ReturnType<typeof filterQuickModels>,
) {
  const models = entries.map((m) => {
    const profiles = m.input_profiles?.map(({ mode, when, params }) => ({
      mode,
      when,
      params,
    }));
    return {
      id: m.id,
      label: m.label,
      provider: m.provider,
      modes: m.modes ?? [],
      description: m.description,
      badge: m.badge,
      config_version: m.config_version,
      template_id: m.template_id,
      premium: m.premium,
      supports_image_mask: m.supports_image_mask,
      per_output_request: m.per_output_request,
      // Flattened group params can merge incompatible with/without-media variants.
      ...(profiles?.length
        ? { input_profiles: profiles }
        : { params: m.params ?? [] }),
    };
  });
  const lines = [
    media === "video"
      ? "Quick video. Pass requested output seconds as top-level duration in create_video. Defaults apply only when unspecified. Match the requested length to a range or discrete choice for the selected mode and reference inputs. Never shorten silently. File duration limits apply to inputs only. Omit duration where it is not listed."
      : "Quick image. Use the selected model and mode in create_image.",
    "Use id as model. Put files in input_assets, named tool fields at the top level and other settings in parameters. Values in brackets are discrete. Only use a parameter when its mode and conditions match. Account limits may further restrict these model capabilities.",
  ];
  if (exclusions)
    lines.push(
      `${models.length} matching ${media} models. These are catalog checks only. Verify individual files and account limits before generation.`,
    );
  else if (!models.length) lines.push(`No ${media} models available.`);
  for (const model of models) {
    lines.push(
      `\n${model.label} (id=${model.id}, provider=${model.provider}) modes: ${model.modes.join(", ")}`,
    );
    if (model.config_version != null)
      lines.push(`Config version ${model.config_version}`);
    if (model.badge) lines.push(`Badge: ${model.badge}`);
    if (model.premium) lines.push("Premium model.");
    if (model.description) lines.push(model.description);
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
      models,
      ...(exclusions && { exclusions }),
    },
  };
}
