import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { resolveLocalFilePath } from "../../api/files.js";
import { withHostedMedia } from "../../api/hosted-media.js";
import { saveUploadedReference } from "../quick-materials.js";
import { registerDirectUpload } from "./direct-upload.js";

const maxBytes = 8 * 1024 * 1024;
const httpsUrl = z.url({ protocol: /^https$/ });

export function registerMaterialUpload(
  server: McpServer,
  client: SoldyAPIClient,
) {
  if (!client.acceptsMaterialUpload) return;
  registerDirectUpload(server, client);
  server.registerTool(
    "upload_material",
    {
      title: "Upload material",
      description:
        "Upload one user-supplied image, video or audio into the authorized workspace. Follow references/material.md for source selection. Supply exactly one host file, HTTPS source_url or local_path (local stdio only). Limits: image 8 MiB (JPG, PNG, WebP), video 400 MiB, audio 100 MiB. Reuse the returned material receipt in the appropriate Studio slot. Uploading does not create a Product, Avatar, Recast reference or generation task. For Recast original videos, use upload_recast_video for reference validation.",
      inputSchema: {
        media_type: z.enum(["image", "video", "audio"]).default("image"),
        file: z
          .object({
            download_url: httpsUrl,
            file_id: z.string().min(1),
            file_name: z.string().optional(),
            mime_type: z.string().optional(),
          })
          .optional(),
        source_url: httpsUrl.optional(),
        ...(client.supportsLocalFileUploads
          ? { local_path: z.string().min(1).optional() }
          : {}),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
        idempotentHint: false,
      },
      _meta: {
        ui: { visibility: ["app", "model"] },
        "openai/widgetAccessible": true,
        "openai/fileParams": ["file"],
      },
    },
    async ({ file, source_url, local_path, media_type }) => {
      if ([file, source_url, local_path].filter(Boolean).length !== 1)
        throw new Error(
          "Supply exactly one source: file, source_url, or local_path.",
        );
      const limit =
        media_type === "image"
          ? maxBytes
          : (media_type === "video" ? 400 : 100) * 1024 * 1024;
      const store = async (blob: Blob, name: string) => {
        if (!blob.size || blob.size > limit)
          throw new Error("File is empty or exceeds this upload source limit.");
        const header = Buffer.from(await blob.slice(0, 12).arrayBuffer());
        const format =
          header.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
            ? ["png", "image/png"]
            : header.subarray(0, 3).toString("hex") === "ffd8ff"
              ? ["jpg", "image/jpeg"]
              : header.toString("ascii", 0, 4) === "RIFF" &&
                  header.toString("ascii", 8, 12) === "WEBP"
                ? ["webp", "image/webp"]
                : undefined;
        if (media_type === "image" && !format)
          throw new Error("Choose a JPG, PNG or WebP image.");
        const filename =
          media_type === "image" && format
            ? `image.${format[0]}`
            : basename(name);
        const upload = await client.uploadBlob(
          "/public/material",
          blob.slice(
            0,
            blob.size,
            media_type === "image" && format ? format[1] : blob.type,
          ),
          filename,
        );
        if (upload.code !== 0)
          throw new Error(upload.msg || "Material upload failed.");
        const saved = await saveUploadedReference(
          client,
          upload.data,
          media_type,
          blob.size,
          basename(name),
          crypto.randomUUID(),
        );
        const material = {
          ...saved,
          name: basename(name),
          media_type,
          status: "uploaded",
        };
        const content: { type: "text"; text: string }[] = [
          { type: "text", text: JSON.stringify(material) },
        ];
        return { structuredContent: { material }, content };
      };
      if (local_path) {
        if (!client.supportsLocalFileUploads)
          throw new Error("Remote connections cannot read local files.");
        const path = resolveLocalFilePath(local_path);
        return store(await openAsBlob(path), basename(path));
      }
      return withHostedMedia(
        file?.download_url ?? source_url ?? "",
        media_type,
        ({ blob, name }) => store(blob, file?.file_name ?? name),
        limit,
      );
    },
  );
}
