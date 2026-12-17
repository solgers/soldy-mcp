import type { SoldyAPIClient } from "../api/client.js";
import { mediaOrigins } from "../ui/resources.js";

type Display = Awaited<ReturnType<SoldyAPIClient["getGenerationDisplay"]>>;

export interface DisplayMetadata {
  media_variant?: Display["variant"];
  media_expires_at?: string;
}

const fields = {
  marketing: ["target_url", "video_url", "thumbnail_url"],
  video: ["video_url", "thumbnail_url", "poster_url"],
  image: ["image_url", "image_urls", "thumbnail_url", "poster_url"],
};

function mediaURL(value: string) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.username && !url.password && mediaOrigins.includes(url.origin))
    return url;
}

function derivativePath(value: unknown) {
  const url = typeof value === "string" && mediaURL(value);
  if (!url) return;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return;
  }
  const parts = path.split("/").filter(Boolean);
  if (url.hostname === "storage.googleapis.com") parts.shift();
  // Only the display endpoint can supply an original for this caller.
  if (parts.includes("generation-originals"))
    throw new Error("Unexpected private media in the stored task.");
  if (parts.length === 5 && parts[3] === "generation-watermarked")
    return parts.join("/");
}

// Resolve only a single completed task. The API decides access at read time.
// Never cache signed links across callers or replace the stored asset identity.
export async function resolveGenerationDisplay(
  client: SoldyAPIClient,
  taskId: string,
  kind: keyof typeof fields,
  source: Record<string, unknown>,
) {
  const results = { ...source };
  const metadata: DisplayMetadata = {};
  const resolved = new Map<string, Display>();
  async function resolveSource(value: unknown) {
    const path = derivativePath(value);
    if (!path) return value;
    const cached = resolved.get(path);
    if (cached) return cached.display_url;
    const display = await client.getGenerationDisplay(taskId, path);
    const expires = display.expires_at;
    if (
      !mediaURL(display.display_url) ||
      (display.variant === "original" &&
        !(expires && Date.parse(expires) > Date.now())) ||
      (metadata.media_variant && metadata.media_variant !== display.variant)
    ) {
      throw new Error(
        "Generated media access changed or expired. Reopen the task to refresh it.",
      );
    }
    resolved.set(path, display);
    metadata.media_variant = display.variant;
    if (
      expires &&
      (!metadata.media_expires_at ||
        Date.parse(expires) < Date.parse(metadata.media_expires_at))
    ) {
      metadata.media_expires_at = expires;
    }
    return display.display_url;
  }

  for (const key of fields[kind]) {
    const value = source[key];
    if (Array.isArray(value)) {
      const urls = [];
      for (const item of value) urls.push(await resolveSource(item));
      results[key] = urls;
    } else if (typeof value === "string") {
      results[key] = await resolveSource(value);
    }
  }
  if (kind === "image" && Array.isArray(source.outputs)) {
    const outputs = [];
    for (const output of source.outputs) {
      outputs.push(
        output?.status === "succeeded" && typeof output.url === "string"
          ? { ...output, url: await resolveSource(output.url) }
          : output,
      );
    }
    results.outputs = outputs;
  }
  return { results, ...metadata };
}
