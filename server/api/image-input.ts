import { z } from "zod";

export const httpsUrl = z.url({ protocol: /^https$/ });
export const hostFile = z.object({
  download_url: httpsUrl,
  file_id: z.string().min(1),
  file_name: z.string().optional(),
  mime_type: z.string().optional(),
});
export const maxImageBytes = 8 * 1024 * 1024;

export async function imageFormat(blob: Blob) {
  const header = Buffer.from(await blob.slice(0, 12).arrayBuffer());
  if (header.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return { ext: "png", mime: "image/png" };
  if (header.subarray(0, 3).toString("hex") === "ffd8ff")
    return { ext: "jpg", mime: "image/jpeg" };
  if (
    header.toString("ascii", 0, 4) === "RIFF" &&
    header.toString("ascii", 8, 12) === "WEBP"
  )
    return { ext: "webp", mime: "image/webp" };
  throw new Error("Choose a JPG, PNG or WebP image.");
}
