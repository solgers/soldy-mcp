import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import { type MediaKind, withHostedMedia } from "../api/hosted-media.js";

const savedItem = z.object({
  id: z.string().startsWith("mlib_"),
  gcs_url: z.array(z.url()).nonempty(),
});
const uploadedFile = z.object({
  url: z.url(),
  mime_type: z.string(),
  type: z.enum(["image", "video", "audio"]),
  filesize: z.number().int().positive(),
});

export async function persistQuickReference(
  client: SoldyAPIClient,
  url: string,
  kind: MediaKind,
) {
  return withHostedMedia(url, kind, async ({ blob, name }) => {
    const upload = await client.uploadBlob("/public/material", blob, name);
    if (upload.code !== 0)
      throw new Error(upload.msg || "Reference upload failed.");
    return saveUploadedReference(
      client,
      upload.data,
      kind,
      blob.size,
      name,
      name,
    );
  });
}

export async function saveUploadedReference(
  client: SoldyAPIClient,
  receipt: unknown,
  kind: MediaKind,
  size: number,
  name: string,
  idempotencyKey: string,
  origin: "quick_generation" | "recast_studio" = "quick_generation",
) {
  const file = uploadedFile.parse(receipt);
  if (file.type !== kind || file.filesize !== size)
    throw new Error("Uploaded reference does not match its input slot.");
  const saved = await client.post("/public/material-library/upload", {
    workspace_id: await client.getDefaultWorkspaceId(),
    gcs_url: [file.url],
    media_type: kind,
    material_category: "unknown",
    material_role: "user",
    upload_origin: origin,
    idempotency_key: idempotencyKey,
    description_info: { name, upload_source: origin },
    material_info: [
      {
        url: file.url,
        filesize: file.filesize,
        mime_type: file.mime_type,
        original_name: name,
      },
    ],
  });
  if (saved.code !== 0)
    throw new Error(
      saved.msg || "Reference could not be saved to the workspace.",
    );
  const item = savedItem.parse(saved.data);
  return { id: item.id, url: item.gcs_url[0] };
}

interface Selection {
  id: string;
  reference_key: string;
  source_type: "upload";
  source_id: string;
  slot_key: string;
  media_type: MediaKind;
  url: string;
}
const ref = z
  .object({
    url: z.url({ protocol: /^https?$/ }),
    material_id: z.string().startsWith("mlib_").optional(),
    reference_key: z.string().min(1).optional(),
  })
  .passthrough();

export async function prepareQuickReferences(
  assets: Record<string, unknown> | undefined,
  requiredSlots: ReadonlySet<string>,
  prompt: string,
  persist: (
    url: string,
    kind: MediaKind,
  ) => Promise<{ id: string; url: string }>,
) {
  const selected: Selection[] = [];
  const inputs: Record<string, unknown> = {};
  const cached = new Map<string, { id: string; url: string }>();
  for (const [slot, value] of Object.entries(assets ?? {})) {
    const kind = slot.includes("image")
      ? "image"
      : slot.includes("video")
        ? "video"
        : slot.includes("audio")
          ? "audio"
          : undefined;
    if (!kind) throw new Error(`Unknown Quick media slot: ${slot}`);
    const list = [];
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry == null || entry === "") {
        list.push(entry);
        continue;
      }
      const parsed = ref.safeParse(
        typeof entry === "string" ? { url: entry } : entry,
      );
      if (!parsed.success)
        throw new Error(`Provide a hosted media URL for ${slot}.`);
      const { url, material_id, reference_key, ...other } = parsed.data;
      const cacheKey = `${kind}:${url}`;
      const saved = material_id
        ? { id: material_id, url }
        : (cached.get(cacheKey) ?? (await persist(url, kind)));
      if (!material_id) cached.set(cacheKey, saved);
      const id = `${slot}-${list.length + 1}`;
      selected.push({
        id,
        reference_key: reference_key ?? id,
        source_type: "upload",
        source_id: saved.id,
        media_type: kind,
        slot_key: slot,
        url: saved.url,
      });
      list.push(
        typeof entry === "string" || slot === "image_urls"
          ? saved.url
          : { ...other, url: saved.url },
      );
    }
    inputs[slot] = Array.isArray(value) ? list : list[0];
  }
  const bindings = Array.from(
    new Set(prompt.match(/@material:\[[^\]\r\n]+\]/g) ?? []),
    (token) => {
      const matches = selected.filter(
        (s) => token === `@material:[${s.reference_key}]`,
      );
      if (matches.length !== 1)
        throw new Error(
          "A prompt material must identify exactly one selected input.",
        );
      const s = matches[0];
      return {
        token,
        material_id: s.id,
        source_id: s.source_id,
        reference_key: s.reference_key,
        url: s.url,
      };
    },
  );
  const required = Array.from(requiredSlots, (key) => {
    const items = selected.filter((s) => s.slot_key === key);
    if (!items.length)
      throw new Error(`Missing required Quick media slot: ${key}`);
    return {
      key,
      accepts: [items[0].media_type],
      material_ids: items.map((s) => s.id),
      status: "valid",
    };
  });
  return {
    input_assets: assets ? inputs : undefined,
    selected_assets: selected,
    reference_bindings: bindings,
    required_slots: required,
  };
}
