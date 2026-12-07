import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { resolveLocalFilePath } from "../../api/files.js";
import { withHostedMedia } from "../../api/hosted-media.js";

export const maxVideoBytes = 300_000_000;
export const fileInput = z.object({
  download_url: z.url({ protocol: /^https$/ }),
  file_id: z.string().min(1),
  mime_type: z.string().optional(),
  file_name: z.string().optional(),
});
const formats = new Map([
  [".mp4", "video/mp4"],
  [".mov", "video/quicktime"],
  [".mkv", "video/x-matroska"],
]);

export async function storeVideo(
  client: SoldyAPIClient,
  blob: Blob,
  name: string,
) {
  if (!blob.size || blob.size > maxVideoBytes)
    throw new Error("Choose a video between 1 byte and 300 MB.");
  const mime = formats.get(extname(name).toLowerCase());
  if (!mime) throw new Error("Choose an MP4, MOV or MKV video.");
  const header = Buffer.from(await blob.slice(0, 16).arrayBuffer());
  const detected =
    mime === "video/x-matroska"
      ? header.subarray(0, 4).toString("hex") === "1a45dfa3"
      : ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(
          header.toString("ascii", 4, 8),
        );
  if (!detected) throw new Error("The file does not match its video format.");
  const response = await client.uploadBlob(
    "/public/material",
    blob.slice(0, blob.size, mime),
    basename(name),
  );
  if (response.code !== 0)
    throw new Error(response.msg || "Video upload failed.");
  return z
    .object({ url: z.url({ protocol: /^https$/ }), type: z.literal("video") })
    .parse(response.data).url;
}

export async function storeLocalVideo(client: SoldyAPIClient, path: string) {
  if (!client.supportsLocalFileUploads)
    throw new Error(
      "This connection cannot read local files. Attach the video in chat or provide an accessible HTTPS video link.",
    );
  const file = resolveLocalFilePath(path);
  if (!(await stat(file)).isFile()) throw new Error("Choose a video file.");
  return storeVideo(client, await openAsBlob(file), basename(file));
}
export async function storeChatVideo(
  client: SoldyAPIClient,
  file: z.infer<typeof fileInput>,
) {
  const suffix = [...formats].find(([, mime]) => mime === file.mime_type)?.[0];
  let downloaded = false;
  try {
    return await withHostedMedia(
      file.download_url,
      "video",
      ({ blob, name }) => {
        downloaded = true;
        const ext = extname(name).toLowerCase();
        const filename =
          file.file_name ||
          `reference${suffix ?? (formats.has(ext) ? ext : ".mp4")}`;
        return storeVideo(client, blob, filename);
      },
      maxVideoBytes,
    );
  } catch (error) {
    if (downloaded) throw error;
    throw new Error(
      "The attached video could not be downloaded. Attach the video again or provide an accessible HTTPS video link.",
    );
  }
}
