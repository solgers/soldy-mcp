import { decode } from "html-entities";
import { voiceQuery } from "./audio/queries.js";
import { imageCount } from "./media-common.js";
import {
  batchQuickItem,
  normalizeQuote,
  quoteWire,
  videoRequest,
} from "./media-quote.js";
import { quickQuery } from "./quick-filter.js";
import { presetQuery } from "./skill.js";
import { fieldAliases, modelFields, typeAlias } from "./visual-input.js";

export function decodeHTML(text: string) {
  return decode(text, { scope: "attribute" });
}

// Validate the common pre-billing inputs without fetching a catalog, getting
// a quote or submitting a job. Model-specific routes still need host review.
export function validSkillMedia(
  media: "audio" | "video" | "image",
  args: unknown,
) {
  try {
    const input = quoteWire.parse(args);
    const { requests, count, ...fields } = normalizeQuote(input, media, []);
    if (requests) return true;
    if (media === "audio") return fields.request?.kind === "speech";
    if (media === "image") {
      imageCount.parse(count ?? 1);
      batchQuickItem.parse(fields);
    } else {
      videoRequest(fields);
    }
    return true;
  } catch {
    // Parser diagnostics may include user input. Only return a compatibility flag.
    return false;
  }
}

// Restrict discovery to filters that can be checked without a live catalog.
const modelLookup = quickQuery
  .pick({ model: true, ratio: true, resolution: true })
  .extend({
    ...fieldAliases,
    type: typeAlias,
    media_type: typeAlias,
  });

export function validSkillQuery(tool: string, args: unknown) {
  if (tool === "get_preset_instructions")
    return presetQuery.safeParse(args).success;
  if (tool === "list_voices") return voiceQuery.safeParse(args).success;
  if (tool !== "models_get" && tool !== "models_list") return false;
  try {
    const { type, media_type, ...fields } = modelLookup.parse(args);
    if (type && media_type && type !== media_type) return false;
    const { model, ...filters } = modelFields([], fields);
    const media = type ?? media_type;
    if (!model && (tool === "models_get" || !media)) return false;
    return media !== "audio" || Object.keys(filters).length === 0;
  } catch {
    return false;
  }
}
