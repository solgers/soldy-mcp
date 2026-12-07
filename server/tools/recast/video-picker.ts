import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { createViewReader, readView, renderView } from "../../ui/resources.js";
import { maxVideoBytes, storeVideo } from "./video-input.js";

const uri = "ui://soldy/recast-upload.html";
const chunkSize = 384 * 1024;
let reservedBytes = 0;
let activeUploads = 0;
const maxActiveUploads = 8;
export type RecastUpload = {
  workspace: string;
  name: string;
  size: number;
  dir: string;
  received: number;
  busy: boolean;
  expiry?: NodeJS.Timeout;
};

export const createRecastUploads = () => new Map<string, RecastUpload>();

// Browser-selected files travel in bounded, app-only chunks. No file bytes in
// model context and no Soldy access token in the iframe.
export function registerVideoPicker(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
  importStored: (
    url: string,
    workspace: string,
    name: string,
  ) => Promise<CallToolResult>,
  uploads: Map<string, RecastUpload>,
) {
  async function discard(id: string, entry: RecastUpload) {
    if (!uploads.delete(id)) return;
    clearTimeout(entry.expiry);
    reservedBytes -= entry.size;
    activeUploads--;
    await rm(entry.dir, { recursive: true, force: true });
  }
  const html = createViewReader(() =>
    renderView(readView("recast/video-upload.html.tmpl"), {
      script: readView("recast/video-upload.js"),
    }),
  );
  server.registerResource(
    "recast-upload",
    uri,
    { mimeType: "text/html;profile=mcp-app" },
    async () => ({
      contents: [
        {
          uri,
          mimeType: "text/html;profile=mcp-app",
          text: html(),
          _meta: {
            ui: {
              domain: new URL(webUrl).origin,
              csp: { resourceDomains: ["blob:"] },
            },
            "openai/widgetCSP": {
              resource_domains: ["blob:"],
              connect_domains: [],
            },
          },
        },
      ],
    }),
  );
  server.registerTool(
    "show_recast_video_upload",
    {
      title: "Upload Recast reference video",
      description:
        "Open one video file picker only when a supplied Recast attachment cannot be read, or the user wants to choose a local video. Prefer import_recast_video for an available attachment, local path or HTTPS source. Uploading imports the original and does not start a render.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: { ui: { resourceUri: uri }, "openai/outputTemplate": uri },
    },
    async () => ({
      content: [
        {
          type: "text",
          text: "Choose the original video in the upload card. If the client cannot show cards, attach the video or supply an accessible HTTPS video link.",
        },
      ],
    }),
  );
  server.registerTool(
    "upload_recast_video_part",
    {
      title: "Upload selected Recast video",
      description:
        "Card-only transfer of one selected original video. The final part imports it into the current workspace.",
      annotations: {
        readOnlyHint: false,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
      inputSchema: {
        upload_id: z.uuid().optional(),
        name: z
          .string()
          .min(1)
          .max(255)
          .refine((name) => [...name].every((c) => c.charCodeAt(0) >= 32))
          .regex(/^[^/\\]+\.(?:mp4|mov|mkv)$/i),
        size: z.number().int().min(1).max(maxVideoBytes),
        offset: z.number().int().nonnegative(),
        part: z
          .string()
          .min(4)
          .max(4 * Math.ceil(chunkSize / 3))
          .base64(),
      },
    },
    async ({ upload_id, name, size, offset, part }) => {
      const workspace = await client.getDefaultWorkspaceId();
      const bytes = Buffer.from(part, "base64");
      if (!bytes.length || bytes.length !== Math.min(chunkSize, size - offset))
        throw new Error("Invalid upload part.");
      const id = upload_id ?? randomUUID();
      let entry = uploads.get(id);
      if (!upload_id) {
        if (
          offset !== 0 ||
          activeUploads >= maxActiveUploads ||
          reservedBytes + size > 2 * maxVideoBytes
        )
          throw new Error("Upload unavailable. Try again later.");
        activeUploads++;
        reservedBytes += size;
        try {
          entry = {
            workspace,
            name,
            size,
            dir: await mkdtemp(join(tmpdir(), "soldy-recast-")),
            received: 0,
            busy: false,
          };
          uploads.set(id, entry);
        } catch (err) {
          activeUploads--;
          reservedBytes -= size;
          throw err;
        }
      }
      if (
        !entry ||
        entry.workspace !== workspace ||
        entry.size !== size ||
        entry.name !== name ||
        entry.received !== offset ||
        entry.busy
      )
        throw new Error(
          "Upload expired or out of sequence. Choose the file again.",
        );
      entry.busy = true;
      clearTimeout(entry.expiry);
      const path = join(entry.dir, "video");
      try {
        await appendFile(path, bytes, { mode: 0o600 });
        entry.received += bytes.length;
        if (entry.received === size) {
          const url = await storeVideo(client, await openAsBlob(path), name);
          return await importStored(url, workspace, name);
        }
        const current = entry;
        entry.expiry = setTimeout(() => {
          void discard(id, current).catch(() => {});
        }, 120_000);
        entry.expiry.unref();
        return {
          structuredContent: { upload_id: id, offset: entry.received },
          content: [],
        };
      } finally {
        entry.busy = false;
        if (
          !entry.expiry ||
          entry.received === size ||
          entry.received === offset
        )
          await discard(id, entry);
      }
    },
  );
}
