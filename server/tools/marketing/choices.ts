// Module metadata and defaults used with the live published Marketing catalog.
// API module definitions and template policies remain the source of truth.

export type VideoAdCategory = "ugc" | "commercial" | "none";

/**
 * Every value `module` accepts on POST /public/project/seedance/generate for
 * the Marketing Studio path: the 21 MS2 modules, the 5 legacy aliases, and the
 * no-template `Direct` fallback. Mirrors `seedanceAllowedModules` minus the
 * Recast Studio (`Recast_*`) values, which the MCP does not expose.
 *
 * This tuple types the catalog below, so a template whose `value` is not listed
 * here is a compile error.
 */
export const MODULE_ENUM_VALUES = [
  "UGC",
  "UGC_Try_On",
  "Unboxing_ASMR",
  "This_Saved_Me",
  "Product_First",
  "Close_Up_Detail_Proof",
  "Show_The_Texture",
  "UGC_Showing_Product",
  "Routine_Insert",
  "Direct_To_Camera",
  "Giant_Figure",
  "Try_It_On_Face",
  "Show_How_It_Works",
  "Unboxing",
  "Hyper_Motion",
  "Before_After",
  "Sneakers_Try_On",
  "Model_Pro_Try_On",
  "TV_Spot",
  "Wild_Concept",
  "Testimonial",
  "Tutorial",
  "Product_Review",
  "Wild_Card",
  "UGC_Virtual_Try_On",
  "Pro_Virtual_Try_On",
  "Direct",
] as const;

export type VideoAdModule = (typeof MODULE_ENUM_VALUES)[number];

export interface VideoAdTemplate {
  /** Module value passed as `module` to the Marketing generate API. */
  value: VideoAdModule;
  name: string;
  description: string;
  /** Preset wall grouping on the web composer. */
  category: VideoAdCategory;
  /** Template needs a presenter avatar reference in image_url. */
  requiresAvatar: boolean;
  /** Module accepts `hook_id` on generate. */
  hookCapable: boolean;
  /** Superseded alias kept for older clients / persisted tasks. */
  legacy?: true;
}

/** The 21 Marketing Studio (MS2) modules, in backend enum order. */
export const VIDEO_AD_TEMPLATES: VideoAdTemplate[] = [
  {
    value: "UGC",
    name: "UGC",
    description: "Authentic creator-style content.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "UGC_Try_On",
    name: "UGC Try On",
    description: "Casual creator trying on the product.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Unboxing_ASMR",
    name: "Unboxing ASMR",
    description: "Satisfying unboxing with immersive sound.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "This_Saved_Me",
    name: "This Saved Me",
    description: "Turn product benefits into a personal success story.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: false,
  },
  {
    value: "Product_First",
    name: "Product In Use",
    description: "Products naturally used in everyday moments.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: false,
  },
  {
    value: "Close_Up_Detail_Proof",
    name: "Close-Up-Detail Proof",
    description: "Close-up product details that build confidence.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: false,
  },
  {
    value: "Show_The_Texture",
    name: "Show the Texture",
    description: "Close-up texture and finish reveal.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: false,
  },
  {
    value: "UGC_Showing_Product",
    name: "UGC Showing Product",
    description: "Creator-style product videos.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Routine_Insert",
    name: "Routine Insert",
    description: "Products blended into everyday routines.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Direct_To_Camera",
    name: "Direct to Camera",
    description: "Creator speaking straight to camera.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Giant_Figure",
    name: "Giant Figure",
    description: "Oversized, scroll-stopping product moments.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Try_It_On_Face",
    name: "Try It On Face",
    description: "Products previewed directly on the face.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Show_How_It_Works",
    name: "Show How It Works",
    description: "Step-by-step product demonstration.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: false,
  },
  {
    value: "Unboxing",
    name: "Unboxing",
    description: "Exciting product reveal through unboxing.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Hyper_Motion",
    name: "Hyper Motion",
    description: "High-energy product motion bursts.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: true,
  },
  {
    value: "Before_After",
    name: "Before & After",
    description: "Visible transformation before and after use.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: false,
  },
  {
    value: "Sneakers_Try_On",
    name: "Sneakers Try-On",
    description: "Sneakers showcased naturally on feet.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Model_Pro_Try_On",
    name: "Model Pro Try-On",
    description: "Professional model showcasing the product.",
    category: "commercial",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "TV_Spot",
    name: "TV Spot / Premium Commercial",
    description: "Cinematic brand-style commercials.",
    category: "commercial",
    requiresAvatar: true,
    hookCapable: true,
  },
  {
    value: "Wild_Concept",
    name: "Wild Concept",
    description: "Turn bold ideas into impossible product ads.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: true,
  },
  {
    value: "Testimonial",
    name: "Testimonial",
    description: "Customer-style testimonial delivered to camera.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
  },
];

/**
 * Pre-MS2 module values the backend still accepts. They map onto the modern
 * templates above; prefer a current module for new renders, and keep these for
 * re-running a task that already carries one.
 */
export const LEGACY_VIDEO_AD_TEMPLATES: VideoAdTemplate[] = [
  {
    value: "Tutorial",
    name: "Tutorial (legacy)",
    description: "Step-by-step tutorials. Superseded by Show How It Works.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
    legacy: true,
  },
  {
    value: "Product_Review",
    name: "Product Review (legacy)",
    description: "Authentic product review. Superseded by Testimonial.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
    legacy: true,
  },
  {
    value: "Wild_Card",
    name: "Wild Card (legacy)",
    description: "Custom creative ideas. Superseded by Wild Concept.",
    category: "commercial",
    requiresAvatar: false,
    hookCapable: false,
    legacy: true,
  },
  {
    value: "UGC_Virtual_Try_On",
    name: "UGC Virtual Try On (legacy)",
    description: "Try-before-you-buy in UGC style. Superseded by UGC Try On.",
    category: "ugc",
    requiresAvatar: true,
    hookCapable: true,
    legacy: true,
  },
  {
    value: "Pro_Virtual_Try_On",
    name: "Pro Virtual Try On (legacy)",
    description: "Polished virtual try-on. Superseded by Model Pro Try-On.",
    category: "commercial",
    requiresAvatar: true,
    hookCapable: false,
    legacy: true,
  },
];

/** No-template fallback: generation runs from prompt + media only. */
export const DIRECT_VIDEO_AD_TEMPLATE: VideoAdTemplate = {
  value: "Direct",
  name: "Direct",
  description:
    "Default fallback (no template). Generation runs from your prompt + media without a Marketing Studio preset.",
  category: "none",
  requiresAvatar: false,
  hookCapable: false,
};

/** Everything `module` accepts on the Marketing Studio path. */
export const ALL_VIDEO_AD_TEMPLATES: VideoAdTemplate[] = [
  ...VIDEO_AD_TEMPLATES,
  ...LEGACY_VIDEO_AD_TEMPLATES,
  DIRECT_VIDEO_AD_TEMPLATE,
];

export function findVideoAdTemplate(
  value: string | undefined,
): VideoAdTemplate | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return ALL_VIDEO_AD_TEMPLATES.find((t) => t.value === trimmed);
}

export function isHookCapableModule(value: string | undefined): boolean {
  return findVideoAdTemplate(value)?.hookCapable === true;
}

export const RATIO_OPTIONS = [
  "16:9",
  "4:3",
  "1:1",
  "3:4",
  "9:16",
  "21:9",
  "adaptive",
] as const;

export const RESOLUTION_OPTIONS = [
  "480p",
  "720p",
  "1080p",
  "4k",
  "1080P",
] as const;

// Only these registry models have a Marketing submission contract.
export const MARKETING_MODELS = [
  {
    id: "seedance-2.5-flash",
    value: "doubao-seedance-2-5-flash-261115",
    name: "Seedance 2.5 Flash",
    resolutions: ["480p", "720p"],
  },
  {
    id: "seedance-2.5",
    value: "doubao-seedance-2-5-260628",
    name: "Seedance 2.5",
    resolutions: ["480p", "720p", "1080p"],
  },
  {
    id: "seedance-2.0",
    value: "doubao-seedance-2-0-260128",
    name: "Seedance 2.0",
    resolutions: ["480p", "720p", "1080p", "4k"],
  },
];

// Duration bounds mirror models.MarketingTemplate* constants.
export const DURATION_MIN_SECONDS = 4;
export const DURATION_MAX_SECONDS = 15;
/** Floor for templates whose hook_config mode is "disabled". */
export const DURATION_HOOK_DISABLED_MIN_SECONDS = 8;
/** Floor once a hook is attached (hook_config mode "inherit"/"allowlist"). */
export const DURATION_WITH_HOOK_MIN_SECONDS = 5;

export const PARAM_DEFAULTS = {
  module: "Direct",
  ratio: "9:16",
  duration: 10,
  resolution: "720p",
  model: "doubao-seedance-2-0-260128",
} as const;

export interface DurationRange {
  minSeconds: number;
  maxSeconds: number;
}

/**
 * Duration window the backend will accept for a published template, mirroring
 * validateMarketingTemplateHookConfig. `hookConfig` is the template row's
 * `hook_config`; `withHook` is whether a hook_id will be attached.
 */
export function templateDurationRange(
  hookConfig: unknown,
  withHook: boolean,
): DurationRange {
  const config =
    hookConfig && typeof hookConfig === "object"
      ? Object.fromEntries(Object.entries(hookConfig))
      : {};
  const mode =
    typeof config.mode === "string" && config.mode.trim().length > 0
      ? config.mode.trim()
      : "inherit";
  const num = (key: string): number | undefined =>
    typeof config[key] === "number" ? config[key] : undefined;

  if (!withHook || mode === "disabled") {
    return clampRange({
      minSeconds:
        num("default_min_seconds") ||
        (mode === "disabled"
          ? DURATION_HOOK_DISABLED_MIN_SECONDS
          : DURATION_MIN_SECONDS),
      maxSeconds: num("default_max_seconds") || DURATION_MAX_SECONDS,
    });
  }
  return clampRange({
    minSeconds: num("hook_min_seconds") || DURATION_WITH_HOOK_MIN_SECONDS,
    maxSeconds: num("hook_max_seconds") || DURATION_MAX_SECONDS,
  });
}

function clampRange(range: DurationRange): DurationRange {
  return {
    minSeconds: Math.max(DURATION_MIN_SECONDS, range.minSeconds),
    maxSeconds: Math.min(DURATION_MAX_SECONDS, range.maxSeconds),
  };
}
