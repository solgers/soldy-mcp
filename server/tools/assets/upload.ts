import { openAsBlob } from "node:fs";
import { basename, extname } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { resolveLocalFilePath } from "../../api/files.js";
import { withHostedMedia } from "../../api/hosted-media.js";
import {
  hostFile,
  httpsUrl,
  imageFormat,
  maxImageBytes,
} from "../../api/image-input.js";
import { saveUploadedReference } from "../quick-materials.js";
import { materialReceipt, registerDirectUpload } from "./direct-upload.js";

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
        "Upload one user-supplied image, video or audio into the authorized workspace. Follow references/material.md for source selection. Supply exactly one host file, HTTPS source_url or local_path (local stdio only). Limits: image 8 MiB (JPG, PNG, WebP), video 400 MiB, audio 100 MiB. Reuse the returned reference object as medias[].value for this workspace. A fresh upload creates a new copy. Honor explicit re-upload requests and check uncertain outcomes before retrying. Uploading does not create a Product, Avatar, Recast reference or generation task. For Audio Studio voice change or cloning use upload_audio. For Recast original videos, use upload_recast_video for reference validation.",
      inputSchema: {
        media_type: z.enum(["image", "video", "audio"]).default("image"),
        file: hostFile.optional(),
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
          ? maxImageBytes
          : (media_type === "video" ? 400 : 100) * 1024 * 1024;
      const store = async (blob: Blob, name: string) => {
        if (!blob.size || blob.size > limit)
          throw new Error("File is empty or exceeds this upload source limit.");
        const format =
          media_type === "image" ? await imageFormat(blob) : undefined;
        const uploadId = crypto.randomUUID();
        const extension = format ? `.${format.ext}` : extname(name);
        const filename = `workspace-${uploadId}${extension}`;
        const upload = await client.uploadBlob(
          "/public/material",
          blob.slice(0, blob.size, format?.mime ?? blob.type),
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
          uploadId,
        );
        const material = {
          ...saved,
          name: basename(name),
          media_type,
          status: "uploaded",
        };
        return materialReceipt(material, {
          size_bytes: blob.size,
          content_type: format?.mime || blob.type || undefined,
          source_file_id: file?.file_id,
        });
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
