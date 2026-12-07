import { z } from "zod";

const media = z.url({ protocol: /^https$/ });
const rowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  video_url: media,
  preview_video_url: media.nullish(),
  showcase_preview_video_url: media.nullish(),
  showcase_video_url: media.nullish(),
  showcase_poster_url: media.nullish(),
  poster_url: media.nullish(),
  duration_ms: z.number().nullish(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  ratio: z.string().nullish(),
  showcase_type: z.string().optional().default("swap_elements"),
  recreate_payload: z
    .object({
      prompt: z.string().optional(),
      model: z.string().optional(),
      ratio: z.string().optional(),
      duration_seconds: z.number().optional(),
      resolution: z.string().optional(),
      keep_original_bgm: z.boolean().optional(),
      images: z
        .array(
          z.object({
            type: z.string().optional(),
            url: media,
            thumbnail_url: media.nullish(),
            reference_key: z.string().nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});

// Match Recast Studio's source video ratio resolution (recast-reference-ratio.ts).
const sourceRatios = new Map([
  ["21:9", 21 / 9],
  ["16:9", 16 / 9],
  ["4:3", 4 / 3],
  ["1:1", 1],
  ["3:4", 3 / 4],
  ["9:16", 9 / 16],
]);

export function sourceRatio(
  row: Pick<z.infer<typeof rowSchema>, "ratio" | "width" | "height">,
): string {
  const label = row.ratio?.trim() ?? "";
  let closest = sourceRatios.has(label) ? label : "9:16";
  if (row.width && row.width > 0 && row.height && row.height > 0) {
    const aspect = row.width / row.height;
    let bestDelta = Number.POSITIVE_INFINITY;
    for (const [preset, value] of sourceRatios) {
      const delta = Math.abs(aspect - value) / value;
      if (delta <= 0.08 && delta < bestDelta) {
        closest = preset;
        bestDelta = delta;
      }
    }
  }
  return closest;
}

const catalogSchema = z.object({
  code: z.literal(0),
  data: z.array(rowSchema),
  page: z.object({
    total_count: z.number(),
    page_index: z.number(),
    total_page: z.number(),
  }),
});

export async function listPublishedShowcases(
  apiUrl: string,
  page: number,
  catalogType: "explore" | "trending",
) {
  const url = new URL("/api/v1/public/recast/templates", apiUrl);
  url.search = new URLSearchParams({
    page: String(page),
    page_size: "3",
    source: "system",
    status: "ready",
    catalog_type: catalogType,
    showcase_type: "swap_elements",
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`Soldy Recast catalog returned HTTP ${response.status}.`);
  }
  const catalog = catalogSchema.parse(await response.json());
  const showcases = catalog.data
    .filter((row) => row.showcase_type === "swap_elements")
    .map((row) => {
      const recipe =
        row.recreate_payload?.model?.trim() &&
        row.recreate_payload.prompt?.trim()
          ? { ...row.recreate_payload, ratio: sourceRatio(row) }
          : null;
      const resultVideo =
        row.showcase_preview_video_url || row.showcase_video_url;
      const referencePreview = row.preview_video_url || row.video_url;
      return {
        id: row.id,
        template_id: row.id,
        name: row.name,
        description: row.description,
        reference: row.video_url,
        referencePreview,
        referencePoster: row.poster_url,
        video: resultVideo || referencePreview,
        poster: resultVideo ? row.showcase_poster_url : row.poster_url,
        hasResultPreview: Boolean(resultVideo),
        durationMs: row.duration_ms,
        recipe,
        prompt: recipe
          ? `Prepare a Soldy Recast draft using "${row.name}" (template ID: ${row.id}).`
          : undefined,
      };
    });
  return { showcases, page: catalog.page };
}
