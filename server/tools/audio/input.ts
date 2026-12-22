import { z } from "zod";
import { outputCount } from "../media-common.js";
import { voiceId } from "./queries.js";
import { audioRequest, batchAudioRequest } from "./quote.js";

const [speech, change, clone] = audioRequest.options;
const pair = {
  voice_id: z.string().min(1).max(128),
  voice_type: z
    .enum(["preset", "element"])
    .describe(
      "Use the pair returned by get_audio_voices. An element must be a compatible, ready Soldy clone.",
    ),
};
const speechParams = speech
  .omit({ text: true, preset_voice_id: true, cloned_voice_id: true })
  .extend({
    kind: z.literal("speech").optional(),
    prompt: speech.shape.text,
    ...pair,
  });
const changeParams = change
  .omit({ preset_voice_id: true, cloned_voice_id: true })
  .extend(pair);

export const audioParams = z.union([
  speechParams.extend({ count: outputCount.optional() }),
  changeParams.extend({ count: outputCount.optional() }),
  clone,
]);
export const indexedAudio = z.strictObject({
  index: z.int().nonnegative(),
  params: z.union([
    speechParams.extend({ count: z.literal(1).optional() }),
    changeParams.extend({ count: z.literal(1).optional() }),
  ]),
});

// Validate the same native request for estimation and submission. Voice
// membership, readiness and model compatibility are checked by quoteAudio.
function normalize(input: z.infer<typeof audioParams>) {
  if (input.kind === "voice_clone") return { request: input, count: 1 };
  const { voice_id, voice_type, count = 1, ...fields } = input;
  const voice =
    voice_type === "preset"
      ? { preset_voice_id: voice_id }
      : { cloned_voice_id: voiceId.parse(voice_id) };
  if (fields.kind === "voice_change")
    return { request: change.parse({ ...fields, ...voice }), count };
  const { prompt, ...settings } = fields;
  return {
    request: speech.parse({
      ...settings,
      ...voice,
      kind: "speech",
      text: prompt,
    }),
    count,
  };
}

export function audioFields(input: {
  params?: unknown;
  request?: unknown;
  count?: number;
}) {
  if (input.params === undefined)
    return {
      request: audioRequest.parse(input.request),
      count: input.count ?? 1,
    };
  if (input.request !== undefined || input.count !== undefined)
    throw new Error("Use params alone, including params.count.");
  return normalize(audioParams.parse(input.params));
}

export const audioItem = z.discriminatedUnion("kind", [
  speech.extend({ index: z.int().nonnegative().optional() }),
  change.extend({ index: z.int().nonnegative().optional() }),
]);

export function audioBatchFields(requests: unknown[]) {
  const indices = new Set<number>();
  const legacy = requests.every(
    (r) => typeof r === "object" && r && "kind" in r,
  );
  return requests.map((raw, position) => {
    if (legacy) return batchAudioRequest.parse(raw);
    const { index, params } = indexedAudio.parse(raw);
    if (indices.has(index)) throw new Error("Each index must be unique.");
    indices.add(index);
    return audioItem.parse({
      ...normalize(params).request,
      ...(index !== position && { index }),
    });
  });
}
