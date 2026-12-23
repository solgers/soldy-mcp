import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { formatApiError } from "../../api/errors.js";
import {
  appAndModel,
  createViewReader,
  mediaOrigins,
  readView,
  renderView,
} from "../../ui/resources.js";
import { registerResultResource } from "../../ui/results.js";
import { jobRecord, readOnly, reply } from "../media-common.js";
import { audioCatalog } from "./catalog.js";

const strings = z.array(z.string());
const credits = z.number().int().nonnegative();
const range = z.object({ min: z.number(), max: z.number() });
const recordingLimits = {
  formats: strings,
  max_bytes: z.number().int().nonnegative(),
  max_seconds: z.number().nonnegative(),
};
const pricing = {
  min_credits: credits,
  id: z.string().min(1),
  vendor: z.string(),
};
const catalog = z.object({
  speech_models: z.array(
    z.looseObject({
      ...pricing,
      max_text_chars: z.number().int().positive(),
      credits_per_1k_chars: credits,
      credits_per_minute: credits.optional(),
      languages: strings,
      speed: range.optional(),
      can_use_clones: z.boolean(),
      options: z.record(z.string(), z.record(z.string(), z.unknown())),
    }),
  ),
  voice_change: z.looseObject({
    ...pricing,
    ...recordingLimits,
    target_voice_vendor: z.string(),
    credits_per_minute: credits,
    options: z.record(z.string(), z.unknown()).optional(),
  }),
  clone_vendors: z.array(
    z.looseObject({
      ...recordingLimits,
      vendor: z.string(),
      model: z.string(),
      min_seconds: z.number().nonnegative(),
      credits,
      takes_sample_text: z.boolean(),
      normalizes_volume: z.boolean(),
    }),
  ),
  limits: z.looseObject({
    max_running_tasks: z.int().positive(),
    running_tasks: z.int().nonnegative().optional(),
    max_voice_name_length: z.number().int().positive(),
    max_sample_text_chars: z.number().int().nonnegative(),
  }),
});

const preset = z.object({
  id: z.string().min(1),
  name: z.string(),
  gender: z.string().optional(),
  languages: strings,
  styles: strings,
  description: z.string().optional(),
  preview_url: z.string(),
});

export const voiceId = z.string().regex(/^audiovoice_[A-Za-z0-9_-]{1,64}$/);
export const voiceQuery = z
  .strictObject({
    source: z.enum(["presets", "cloned"]).default("presets"),
    model: z.string().min(1).max(128).optional(),
    voice_id: voiceId.optional(),
    query: z.string().trim().min(1).max(200).optional(),
    page: z.number().int().positive().optional(),
    page_size: z.number().int().min(1).max(50).optional(),
  })
  .refine(
    ({ source, model, query, page, page_size }) =>
      source !== "cloned" || !(model || query || page || page_size),
    "For cloned voices supply only an optional voice_id.",
  )
  .refine(
    ({ source, voice_id }) => source !== "presets" || !voice_id,
    "For presets omit voice_id.",
  );
export const audioTaskId = z.string().regex(/^audiotask_[A-Za-z0-9_-]{1,64}$/);
export const audioTaskKind = z.enum(["speech", "voice_change"]);
const progress = {
  credits,
  failure_code: z.string().optional(),
  created_at: z.string().optional(),
  completed_at: z.string().optional(),
};

// Keep private training samples and source recordings out of MCP history.
export const clonedVoice = z.object({
  ...progress,
  id: voiceId,
  name: z.string(),
  vendor: z.string(),
  status: z.enum(["cloning", "ready", "failed", "gone"]),
  models: strings,
  clone_model: z.string().optional(),
  expires_at: z.string().optional(),
});
export const audioTask = z.object({
  ...progress,
  id: audioTaskId,
  kind: audioTaskKind,
  model: z.string(),
  status: z.enum(["running", "succeeded", "failed"]),
  is_mine: z.literal(true),
  voice_name: z.string().optional(),
  preset_voice_id: z.string().optional(),
  cloned_voice_id: voiceId.optional(),
  characters: z.number().int().optional(),
  source_duration_ms: z.number().int().optional(),
  duration_ms: z.number().int().optional(),
  output_url: z.url({ protocol: /^https$/ }).optional(),
});

// Older APIs can include a recording URL in the human-readable error.
export function formatAudioError(response: {
  msg?: string;
  msg_code?: string;
}) {
  const message = formatApiError(response);
  return /https?:\/\/|audioupload_|audio-recordings\//i.test(message)
    ? "Audio Studio rejected the request. Verify the recording and settings."
    : message;
}

async function read(
  client: SoldyAPIClient,
  workspace_id: string,
  path: string,
  params: Record<string, string> = {},
  signal?: AbortSignal,
) {
  const response = await client.get(
    `/public/audio/${path}`,
    {
      ...params,
      workspace_id,
    },
    signal,
  );
  if (response.code !== 0) throw new Error(formatAudioError(response));
  return response;
}

export async function availableAudioSlots(
  client: SoldyAPIClient,
  workspace: string,
  signal: AbortSignal,
) {
  const result = await read(
    client,
    workspace,
    "catalog",
    { include_running_tasks: "true" },
    signal,
  );
  const { max_running_tasks, running_tasks } = catalog.parse(
    result.data,
  ).limits;
  if (running_tasks === undefined)
    throw new Error("Audio task capacity is unavailable.");
  return Math.max(0, max_running_tasks - running_tasks);
}

export async function readCatalog(client: SoldyAPIClient, workspace: string) {
  const parsed = catalog.parse((await read(client, workspace, "catalog")).data);
  // A model billed per minute of audio (Seed Audio's several-voice scripts)
  // cannot be quoted by characters, and MCP sends no scripts.
  return {
    ...parsed,
    speech_models: parsed.speech_models.filter((m) => !m.credits_per_minute),
  };
}

export async function readPresets(
  client: SoldyAPIClient,
  workspace: string,
  model: string,
  signal?: AbortSignal,
) {
  return z
    .array(preset)
    .parse(
      (await read(client, workspace, "preset-voices", { model }, signal)).data,
    );
}

export async function readVoice(
  client: SoldyAPIClient,
  workspace: string,
  id: string,
) {
  const voice = clonedVoice.parse(
    (await read(client, workspace, `cloned-voices/${id}`)).data,
  );
  if (voice.id !== id) throw new Error("Unexpected cloned voice ID.");
  return voice;
}

export function registerAudioVoices(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
  const resourceUri = "ui://soldy/voices.html";
  const readHtml = createViewReader(() =>
    renderView(readView("audio/voices.html.tmpl"), {
      styles: readView("audio/voices.css"),
      bridge: readView("shared/card.js"),
      script: readView("audio/voices.js"),
      mediaOrigins: JSON.stringify(mediaOrigins),
    }),
  );
  registerResultResource(server, webUrl, "voices", readHtml);
  server.registerTool(
    "get_audio_voices",
    {
      title: "List voices",
      description:
        "Show a voice picker for speech or voice change. Defaults to presets for the live default speech model. Use the returned voice_id and voice_type pair. Play previews without selecting. Choosing a name continues the pending audio request in chat with the selected ID. Search presets by ID, name, language or style. Use source=cloned to list your voices or check one clone by voice_id.",
      inputSchema: voiceQuery,
      annotations: readOnly,
      _meta: {
        ...appAndModel,
        ui: { ...appAndModel.ui, resourceUri },
        "openai/outputTemplate": resourceUri,
      },
    },
    async ({ source, model, voice_id, query, page, page_size }) => {
      const workspace = await client.getDefaultWorkspaceId();
      if (source === "cloned") {
        const withPair = (v: z.infer<typeof clonedVoice>) => ({
          ...v,
          voice_id: v.id,
          voice_type: "element",
        });
        if (voice_id)
          return reply({
            voice: withPair(await readVoice(client, workspace, voice_id)),
          });
        const response = await read(client, workspace, "cloned-voices");
        const result = z
          .object({
            voices: z.array(clonedVoice),
            held: z.number().int(),
            limit: z.number().int(),
          })
          .parse(response.data);
        return reply({ ...result, voices: result.voices.map(withPair) });
      }
      if (!model)
        model = audioCatalog(
          await readCatalog(client, workspace),
        ).default_model_id;
      if (!model)
        throw new Error(
          "For presets supply a model from get_models with media_type=audio.",
        );
      const all = await readPresets(client, workspace, model);
      const term = query?.toLowerCase();
      const matches = term
        ? all.filter((v) =>
            [
              v.id,
              v.name,
              v.description,
              v.gender,
              ...v.styles,
              ...v.languages,
            ].some((value) => value?.toLowerCase().includes(term)),
          )
        : all;
      const size = page_size ?? 16;
      const start = ((page ?? 1) - 1) * size;
      return reply({
        model,
        voices: matches
          .slice(start, start + size)
          .map((v) => ({ ...v, voice_id: v.id, voice_type: "preset" })),
        total: matches.length,
        page: page ?? 1,
        page_size: size,
        ...(query && { query }),
        has_more: start + size < matches.length,
      });
    },
  );
}

export async function readAudioTask(
  client: SoldyAPIClient,
  workspace: string,
  id: string,
) {
  return (await readAudioPreview(client, workspace, id)).task;
}

// The transcript belongs only to the creator's single speech widget.
// Keep it out of the task schema used by history and batch results.
export async function readAudioPreview(
  client: SoldyAPIClient,
  workspace: string,
  id: string,
) {
  const { data } = await read(client, workspace, `tasks/${id}`);
  const task = audioTask.parse(data);
  if (task.id !== id) throw new Error("Unexpected audio task ID.");
  const text =
    task.kind === "speech" &&
    task.status === "succeeded" &&
    data &&
    typeof data === "object" &&
    "text" in data &&
    typeof data.text === "string"
      ? data.text
      : undefined;
  return { task, text };
}

export async function listAudioTasks(
  client: SoldyAPIClient,
  {
    kind,
    cursor,
    page_size,
  }: {
    kind?: z.infer<typeof audioTaskKind>;
    cursor?: string;
    page_size?: number;
  },
) {
  const workspace = await client.getDefaultWorkspaceId();
  const result = await read(client, workspace, "tasks", {
    mine: "true",
    page_size: String(page_size ?? 20),
    ...(kind && { kind }),
    ...(cursor && { cursor }),
  });
  return reply({
    items: z.array(audioTask).parse(result.data).map(jobRecord),
    has_more: result.page?.has_more ?? false,
    next_cursor: result.page?.next_cursor,
  });
}
