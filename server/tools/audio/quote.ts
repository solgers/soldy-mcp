import { createHash } from "node:crypto";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { readCatalog, readPresets, readVoice, voiceId } from "./queries.js";
import { recordingSchema } from "./upload.js";

const voice = {
  preset_voice_id: z.string().min(1).max(128).optional(),
  cloned_voice_id: voiceId.optional(),
};
const elevenlabs = z.strictObject({
  stability: z.number().optional(),
  similarity: z.number().optional(),
});
const speechOptions = z.strictObject({
  fish: z.strictObject({ volume_db: z.number() }).optional(),
  minimax: z
    .strictObject({
      volume: z.number().optional(),
      pitch: z.int().optional(),
      emotion: z.string().min(1).optional(),
      modify_pitch: z.int().optional(),
      modify_intensity: z.int().optional(),
      modify_timbre: z.int().optional(),
      sound_effect: z.string().min(1).optional(),
    })
    .optional(),
  seed: z
    .strictObject({
      volume: z.number().optional(),
      pitch: z.int().optional(),
      instruction: z.string().trim().min(1).optional(),
    })
    .optional(),
  elevenlabs: elevenlabs.optional(),
});

export const batchAudioRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("speech"),
    model: z.string().min(1).max(128),
    text: z
      .string()
      .refine((s) => s.trim().length > 0, "Provide the text to speak."),
    ...voice,
    language: z
      .string()
      .regex(/^[a-z]{2}$/)
      .optional(),
    speed: z.number().positive().optional(),
    options: speechOptions.optional(),
  }),
  z.strictObject({
    kind: z.literal("voice_change"),
    recording: recordingSchema,
    ...voice,
    options: z
      .strictObject({
        elevenlabs: elevenlabs.extend({
          style: z.number().optional(),
          speaker_boost: z.boolean().optional(),
          remove_background_noise: z.boolean().optional(),
        }),
      })
      .optional(),
  }),
]);

export const audioRequest = z.discriminatedUnion("kind", [
  ...batchAudioRequest.options,
  z.strictObject({
    kind: z.literal("voice_clone"),
    vendor: z.string().min(1).max(64),
    name: z.string().trim().min(1),
    recording: recordingSchema,
    sample_text: z.string().trim().min(1).optional(),
    denoise: z.boolean().optional(),
    normalize_volume: z.boolean().optional(),
  }),
]);

type AudioRequest = z.infer<typeof audioRequest>;
type Catalog = Awaited<ReturnType<typeof readCatalog>>;

function checkRecording(
  recording: z.infer<typeof recordingSchema>,
  limits: Catalog["voice_change"] | Catalog["clone_vendors"][number],
  minSeconds = 0,
) {
  const seconds = recording.duration_ms / 1000;
  if (
    !limits.formats.includes(recording.format) ||
    (limits.max_bytes > 0 && recording.size_bytes > limits.max_bytes) ||
    (limits.max_seconds > 0 && seconds > limits.max_seconds) ||
    seconds < minSeconds
  )
    throw new Error(
      "Recording does not meet this model's format, size or duration limits. Check get_models with media_type=audio.",
    );
}

const bounds = z.object({
  min: z.number(),
  max: z.number(),
  integer: z.boolean().optional(),
});

function checkOptions(
  options: Record<string, unknown>,
  rules: Record<string, unknown> | undefined,
) {
  if (!rules)
    throw new Error("These options are unavailable for the selected model.");
  for (const [key, value] of Object.entries(options)) {
    if (typeof value === "number") {
      const rule = bounds.safeParse(
        rules[key.startsWith("modify_") ? "voice_modify" : key],
      );
      if (
        !rule.success ||
        value < rule.data.min ||
        value > rule.data.max ||
        (rule.data.integer && !Number.isInteger(value))
      )
        throw new Error(
          `Unsupported ${key} value. Check the model limits in get_models with media_type=audio.`,
        );
    } else if (typeof value === "string") {
      if (key === "instruction") {
        const max = z.number().int().parse(rules.max_instruction_chars);
        if (Array.from(value).length > max)
          throw new Error("Instruction exceeds the model limit.");
      } else if (!z.array(z.string()).parse(rules[`${key}s`]).includes(value)) {
        throw new Error(`Unsupported ${key} for this model.`);
      }
    }
  }
}

// Estimate with live rates. The API probes private recordings and calculates
// the actual charge using the stored recording and current price.
function price(request: AudioRequest, catalog: Catalog) {
  switch (request.kind) {
    case "speech": {
      const model = catalog.speech_models.find((m) => m.id === request.model);
      if (!model)
        throw new Error(
          "Choose a speech model from get_models with media_type=audio.",
        );
      // Go counts untrimmed Unicode code points, including inline delivery tags.
      const characters = Array.from(request.text).length;
      if (characters > model.max_text_chars)
        throw new Error(`Speech exceeds ${model.max_text_chars} characters.`);
      if (
        request.language &&
        model.languages.length &&
        !model.languages.includes(request.language)
      )
        throw new Error("The selected model does not support that language.");
      if (
        request.speed !== undefined &&
        (!model.speed ||
          request.speed < model.speed.min ||
          request.speed > model.speed.max)
      )
        throw new Error("The selected model does not support that speed.");
      if (request.cloned_voice_id && !model.can_use_clones)
        throw new Error("Choose a preset for this model.");
      for (const [group, options] of Object.entries(request.options ?? {})) {
        checkOptions(options, model.options[group]);
      }
      return {
        model: model.id,
        vendor: model.vendor,
        characters,
        credits: Math.max(
          model.min_credits,
          Math.ceil((characters * model.credits_per_1k_chars) / 1000),
        ),
      };
    }
    case "voice_change": {
      const model = catalog.voice_change;
      checkRecording(request.recording, model);
      if (request.options)
        checkOptions(request.options.elevenlabs, model.options);
      const duration_ms = request.recording.duration_ms;
      return {
        model: model.id,
        vendor: model.target_voice_vendor,
        duration_ms,
        credits: Math.max(
          model.min_credits,
          Math.ceil((duration_ms * model.credits_per_minute) / 60_000),
        ),
      };
    }
    case "voice_clone": {
      const vendor = catalog.clone_vendors.find(
        (v) => v.vendor === request.vendor,
      );
      if (!vendor)
        throw new Error(
          "Choose a cloning vendor from get_models with media_type=audio.",
        );
      checkRecording(request.recording, vendor, vendor.min_seconds);
      if (
        Array.from(request.name).length > catalog.limits.max_voice_name_length
      )
        throw new Error("Voice name is too long.");
      if (
        request.sample_text &&
        (!vendor.takes_sample_text ||
          Array.from(request.sample_text).length >
            catalog.limits.max_sample_text_chars)
      )
        throw new Error(
          "Check sample text support and length for this vendor.",
        );
      if (request.normalize_volume && !vendor.normalizes_volume)
        throw new Error("This vendor does not support volume normalization.");
      return {
        model: vendor.model,
        vendor: vendor.vendor,
        duration_ms: request.recording.duration_ms,
        credits: vendor.credits,
      };
    }
  }
}

// Share the workspace, rates and voice lookups only within this quote.
export async function audioQuoteBatch(client: SoldyAPIClient) {
  const workspace_id = await client.getDefaultWorkspaceId();
  const [catalog, available_credits] = await Promise.all([
    readCatalog(client, workspace_id),
    client.availableCredits(),
  ]);
  return {
    workspace_id,
    catalog,
    available_credits,
    presets: new Map<string, ReturnType<typeof readPresets>>(),
    clones: new Map<string, ReturnType<typeof readVoice>>(),
  };
}

export async function quoteAudio(
  client: SoldyAPIClient,
  request: AudioRequest,
  batch?: Awaited<ReturnType<typeof audioQuoteBatch>>,
) {
  const workspace_id =
    batch?.workspace_id ?? (await client.getDefaultWorkspaceId());
  const catalog = batch?.catalog ?? (await readCatalog(client, workspace_id));
  const { credits, ...details } = price(request, catalog);
  if (request.kind !== "voice_clone") {
    const { preset_voice_id, cloned_voice_id } = request;
    if (Boolean(preset_voice_id) === Boolean(cloned_voice_id))
      throw new Error("Choose exactly one preset_voice_id or cloned_voice_id.");
    if (cloned_voice_id) {
      const pending =
        batch?.clones.get(cloned_voice_id) ??
        readVoice(client, workspace_id, cloned_voice_id);
      batch?.clones.set(cloned_voice_id, pending);
      const clone = await pending;
      if (
        clone.status !== "ready" ||
        clone.vendor !== details.vendor ||
        (request.kind === "speech" && !clone.models.includes(request.model))
      )
        throw new Error(
          "Choose a ready cloned voice compatible with the selected model.",
        );
    } else {
      const pending =
        batch?.presets.get(details.model) ??
        readPresets(client, workspace_id, details.model);
      batch?.presets.set(details.model, pending);
      const voices = await pending;
      if (!voices.some((v) => v.id === preset_voice_id))
        throw new Error(
          "Choose a preset returned for this model by get_audio_voices.",
        );
    }
  }
  const available_credits =
    batch?.available_credits ?? (await client.availableCredits());
  // Bind approval to the workspace and the selected inputs across stateless
  // requests. Live rates can change between the estimate and submission.
  const quote_id = createHash("sha256")
    .update(JSON.stringify([workspace_id, request, details.model]))
    .digest("hex");
  return {
    media_type: "audio",
    ...details,
    kind: request.kind,
    workspace_id,
    estimated_credits: credits,
    available_credits,
    can_afford: available_credits >= credits,
    billing: { workspace_id, credits, quote_id },
    submitted: false,
  };
}
