import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { resolveLocalFilePath } from "../../api/files.js";
import { withHostedMedia } from "../../api/hosted-media.js";
import { hostFile, httpsUrl } from "../../api/image-input.js";
import { formatAudioError } from "./queries.js";

const maxRecordingBytes = 50 * 1024 * 1024;

// Keep the opaque receipt intact for pricing. Only the API can resolve it,
// after checking its owner, workspace and stored duration.
export const recordingSchema = z
  .strictObject({
    recording_id: z
      .string()
      .regex(
        /^audiorec_[A-Z2-7]{26,64}\.(mp3|wav|m4a|ogg|flac|aac)$/,
        "Use the recording returned by upload_audio.",
      ),
    format: z.enum(["mp3", "wav", "m4a", "ogg", "flac", "aac"]),
    size_bytes: z.number().int().positive().max(maxRecordingBytes),
    duration_ms: z.number().int().positive().max(300_000),
    content_type: z
      .enum([
        "audio/mpeg",
        "audio/wav",
        "audio/mp4",
        "audio/ogg",
        "audio/flac",
        "audio/aac",
      ])
      .optional(),
  })
  .refine(
    (recording) => recording.recording_id.endsWith(`.${recording.format}`),
    {
      message: "The recording ID and format do not match.",
    },
  );

export function registerAudioUpload(server: McpServer, client: SoldyAPIClient) {
  if (!client.acceptsMaterialUpload) return;
  server.registerTool(
    "upload_audio",
    {
      title: "Upload an Audio Studio recording",
      description:
        "Privately upload one authorized recording for voice change or voice cloning. Supply exactly one attachment, HTTPS source_url or local_path (local stdio only). Accepts MP3, WAV, M4A, OGG, FLAC and AAC up to 50 MiB and five minutes. Reuse the entire recording receipt for estimates and creation in this workspace. Uploading alone does not clone a voice or generate audio.",
      inputSchema: z.strictObject({
        file: hostFile.optional(),
        source_url: httpsUrl.optional(),
        ...(client.supportsLocalFileUploads
          ? { local_path: z.string().trim().min(1).optional() }
          : {}),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: { "openai/fileParams": ["file"] },
    },
    async ({ file, source_url, local_path }) => {
      if ([file, source_url, local_path].filter(Boolean).length !== 1)
        throw new Error("Supply exactly one recording source.");
      const workspace_id = await client.getDefaultWorkspaceId();
      const store = async (
        blob: Blob,
        name: string,
      ): Promise<CallToolResult> => {
        if (!blob.size || blob.size > maxRecordingBytes)
          throw new Error("Choose a recording between 1 byte and 50 MiB.");
        const response = await client.uploadBlob(
          "/public/audio/recordings",
          blob,
          basename(name) || "recording",
          { workspace_id },
        );
        if (response.code !== 0) throw new Error(formatAudioError(response));
        const receipt = recordingSchema.safeParse(response.data);
        if (!receipt.success)
          throw new Error("No valid private recording receipt was returned.");
        const recording = receipt.data;
        if (recording.size_bytes !== blob.size)
          throw new Error("The uploaded recording size does not match.");
        const data = { recording };
        return {
          structuredContent: data,
          content: [{ type: "text", text: JSON.stringify(data) }],
        };
      };
      if (typeof local_path === "string") {
        if (!client.supportsLocalFileUploads)
          throw new Error("Remote connections cannot read local files.");
        const path = resolveLocalFilePath(local_path);
        if (!(await stat(path)).isFile()) throw new Error("Choose a file.");
        return store(await openAsBlob(path), path);
      }
      return withHostedMedia(
        file?.download_url ?? source_url ?? "",
        "audio",
        ({ blob, name }) => store(blob, file?.file_name ?? name),
        maxRecordingBytes,
      );
    },
  );
}
