import type { readCatalog } from "./queries.js";

type Catalog = Awaited<ReturnType<typeof readCatalog>>;
type Guide = { description: string; purpose?: string };
const defaultSpeech = "seed-tts-3.0";

// Model IDs, voices, settings and prices always come from the live catalog.
// Only highlight models with a distinct reason to select them.
const speech = new Map<string, Guide>([
  [
    defaultSpeech,
    {
      description:
        "Preset speech with inline cues for emotion, whispers and reactions.",
      purpose:
        "Default for narration with a preset voice, including scripts with line-by-line direction.",
    },
  ],
  [
    "seed-tts-2.0",
    {
      description:
        "Preset speech with a separate natural-language instruction for delivery.",
      purpose:
        "Choose when reading direction should stay outside the spoken script.",
    },
  ],
  [
    "speech-2.8-hd",
    {
      description:
        "MiniMax speech with emotion, pitch, speed and vocal effects.",
      purpose:
        "Choose for character voices that need a specific emotion or vocal effect.",
    },
  ],
  [
    "s2.1-pro",
    {
      description:
        "Fish Audio speech with speed, volume in decibels and inline pause cues.",
      purpose:
        "Choose for a timed voiceover with deliberate breaks and changes in volume.",
    },
  ],
  [
    "speech-2.8-turbo",
    {
      description:
        "MiniMax speech with adjustable pace, pitch and emotion using the same voice family as HD.",
    },
  ],
  [
    "eleven-v4",
    {
      description:
        "Expressive speech with inline delivery cues and controls for voice stability and similarity.",
    },
  ],
  [
    "eleven-v4-turbo",
    {
      description:
        "ElevenLabs speech with the same preset voices and delivery controls as v4.",
    },
  ],
]);

const cloning = new Map<string, string>([
  [
    "elevenlabs",
    "Create a reusable voice for ElevenLabs speech and voice change from an authorized recording.",
  ],
  [
    "minimax",
    "Create a voice for MiniMax HD and Turbo with optional sample volume normalization.",
  ],
  [
    "fish_audio",
    "Create a Fish Audio voice from an authorized recording and an optional transcript.",
  ],
]);

function label(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

// Prefer published guidance, including for models added after this release.
function guided<T extends Record<string, unknown>>(entry: T, fallback: Guide) {
  const { description, purpose, ...settings } = entry;
  const selection = label(purpose) || fallback.purpose;
  return {
    ...settings,
    description: label(description) || fallback.description,
    ...(selection && { purpose: selection }),
  };
}

export function audioCatalog(catalog: Catalog, model?: string) {
  const speechModels = catalog.speech_models
    .filter((m) => !model || m.id === model)
    .map((m) =>
      guided(
        { ...m, kind: "speech" },
        speech.get(m.id) ?? {
          description:
            "Synthesize speech from a script using a compatible voice.",
        },
      ),
    );
  const preferred = speechModels.findIndex((m) => m.id === defaultSpeech);
  if (preferred > 0) speechModels.unshift(...speechModels.splice(preferred, 1));
  const change = catalog.voice_change;
  const voice_change =
    !model || change.id === model
      ? guided(
          { ...change, kind: "voice_change" },
          {
            description:
              "Convert a recorded performance to a compatible target voice.",
          },
        )
      : undefined;

  // A vendor's clone training model may differ from the selected playback model.
  const clone_vendors = catalog.clone_vendors
    .filter(
      (v) =>
        !model ||
        v.model === model ||
        v.vendor === voice_change?.target_voice_vendor ||
        speechModels.some((m) => m.can_use_clones && m.vendor === v.vendor),
    )
    .map((v) =>
      guided(v, {
        description:
          cloning.get(v.vendor) ??
          "Create a reusable voice from an authorized sample.",
      }),
    );
  if (!speechModels.length && !clone_vendors.length && !voice_change)
    throw new Error(
      "Unknown model. Specify media_type and omit model to list available IDs.",
    );
  return {
    media_type: "audio",
    ...(preferred >= 0 && { default_model_id: defaultSpeech }),
    models: voice_change ? [...speechModels, voice_change] : speechModels,
    clone_vendors,
    limits: catalog.limits,
  };
}
