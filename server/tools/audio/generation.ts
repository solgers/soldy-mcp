import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type ApiResponse,
  type SoldyAPIClient,
  SoldyHttpError,
} from "../../api/client.js";
import { formatApiError, insufficientCreditsResult } from "../../api/errors.js";
import { creationResultTemplate } from "../../ui/resources.js";
import type { SubmitCopies } from "../media-batch.js";
import {
  confirmedBilling,
  jobReceipt,
  jobRecord,
  outputCount,
  reply,
} from "../media-common.js";
import { audioFields, audioParams } from "./input.js";
import { audioTask, clonedVoice, formatAudioError } from "./queries.js";
import { audioRequest, quoteAudio } from "./quote.js";

function submission(request: z.infer<typeof audioRequest>) {
  if (request.kind === "speech") {
    const { kind, ...body } = request;
    return { path: "speech", body };
  }
  const { kind, recording, ...body } = request;
  return {
    path: kind === "voice_clone" ? "cloned-voices" : "voice-changes",
    body: {
      ...body,
      recording_id: recording.recording_id,
      ...(kind === "voice_change" && {
        expected_duration_ms: recording.duration_ms,
      }),
    },
  };
}

export async function submitAudio(
  client: SoldyAPIClient,
  request: z.infer<typeof audioRequest>,
  workspace: string,
) {
  const { path, body } = submission(request);
  const response = await client.post(`/public/audio/${path}`, {
    ...body,
    workspace_id: workspace,
  });
  return response.code === 0
    ? response
    : { ...response, msg: formatAudioError(response) };
}

export function registerAudioGeneration(
  server: McpServer,
  client: SoldyAPIClient,
  submitCopies: SubmitCopies,
) {
  server.registerTool(
    "create_audio",
    {
      _meta: creationResultTemplate,
      title: "Generate speech, change a voice or clone a voice",
      description:
        "Submit the exact params and billing from get_quote with media_type=audio once after explicit user approval. Set params.count for 1-6 identical speech or voice change tasks. For different inputs use create_audio_batch. Speech and voice change open a card immediately, including count. Pass the returned jobs array directly to jobs_wait when nonempty. Reuse the card. Recheck only active IDs. Cloning is single and requires permission to use the speaker's voice. Check clones with get_audio_voices. The API charges actual usage, which may differ from the estimate. Never resubmit to check progress.",
      inputSchema: z.strictObject({
        params: audioParams.optional(),
        request: audioRequest
          .optional()
          .describe("Legacy audio request. Omit with params."),
        count: outputCount.optional(),
        billing: confirmedBilling,
        confirmed: z
          .literal(true)
          .describe("The user approved these settings and estimated credits."),
        voice_rights_confirmed: z
          .literal(true)
          .optional()
          .describe(
            "Required for voice_clone. Confirm the user owns the voice or has the speaker's permission.",
          ),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (
      { billing, confirmed, voice_rights_confirmed, ...input },
      { signal },
    ) => {
      const { request, count } = audioFields(input);
      const cloning = request.kind === "voice_clone";
      if (count > 1) {
        if (cloning) throw new Error("Clone only one voice at a time.");
        return submitCopies(
          "audio",
          request,
          count,
          billing,
          confirmed,
          signal,
        );
      }
      if (cloning && !voice_rights_confirmed)
        throw new Error("Confirm permission to clone this speaker's voice.");
      const quote = await quoteAudio(client, request);
      if (
        billing.workspace_id !== quote.workspace_id ||
        billing.quote_id !== quote.billing.quote_id
      )
        throw new Error(
          "The audio request or workspace changed. Confirm the new request before submitting.",
        );
      if (!quote.can_afford)
        return insufficientCreditsResult({
          credits: quote.estimated_credits,
          available_credits: quote.available_credits,
        });

      const check = cloning
        ? "get_audio_voices"
        : "get_tasks with media_type=audio";
      const uncertain = `Audio submission status is unknown. Check ${check} before any retry.`;
      let response: ApiResponse;
      try {
        response = await submitAudio(client, request, billing.workspace_id);
      } catch (error) {
        if (
          error instanceof SoldyHttpError &&
          error.status < 500 &&
          ![408, 409].includes(error.status)
        )
          throw error;
        throw new Error(uncertain, { cause: error });
      }
      if (!Number.isInteger(response.code)) throw new Error(uncertain);
      if (response.code !== 0) {
        if (response.msg_code === "INSUFFICIENT_CREDITS")
          return insufficientCreditsResult();
        throw new Error(formatApiError(response));
      }
      if (cloning) {
        const voice = clonedVoice.safeParse(response.data);
        if (!voice.success) throw new Error(uncertain);
        return reply({ submitted: true, voice: voice.data });
      }
      const task = audioTask.safeParse(response.data);
      if (!task.success || task.data.kind !== request.kind)
        throw new Error(uncertain);
      return reply({
        submitted: true,
        task: jobRecord(task.data),
        kind: "audio",
        ...jobReceipt(task.data.id),
        status: task.data.status,
      });
    },
  );
}
