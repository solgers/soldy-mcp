import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { extname } from "node:path";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import { isLocalPath, resolveLocalFilePath } from "../api/files.js";
import {
  type HostedMedia,
  type MediaKind,
  withHostedMedia,
} from "../api/hosted-media.js";

const savedItem = z.object({
  id: z.string().startsWith("mlib_"),
  gcs_url: z.tuple([z.url()]).rest(z.url()),
});
const uploadedFile = z.object({
  url: z.url(),
  mime_type: z.string(),
  type: z.enum(["image", "video", "audio"]),
  filesize: z.number().int().positive(),
});

const hostedURL = z.url({ protocol: /^https?$/ });

export async function persistQuickReference(
  client: SoldyAPIClient,
  workspaceId: string,
  source: string,
  kind: MediaKind,
) {
  async function store({ blob, name }: HostedMedia) {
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
      "quick_generation",
      workspaceId,
    );
  }
  if (hostedURL.safeParse(source).success)
    return withHostedMedia(source, kind, store);
  if (!client.supportsLocalFileUploads || !isLocalPath(source))
    throw new Error("Provide a hosted HTTP(S) media URL.");
  // Register local stdio inputs from the first upload, without downloading
  // and uploading the returned storage URL a second time.
  const path = resolveLocalFilePath(source);
  const blob = await openAsBlob(path);
  if (!blob.size) throw new Error("The reference file is empty.");
  const hash = createHash("sha256");
  for await (const chunk of blob.stream()) hash.update(chunk);
  const ext = extname(path).toLowerCase();
  return store({
    blob,
    name: `quick-${hash.digest("hex")}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ""}`,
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
  workspaceId?: string,
) {
  const file = uploadedFile.parse(receipt);
  if (file.type !== kind || file.filesize !== size)
    throw new Error("Uploaded reference does not match its input slot.");
  const saved = await client.post("/public/material-library/upload", {
    workspace_id: workspaceId ?? (await client.getDefaultWorkspaceId()),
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

const sources = z.enum(["upload", "product", "avatar", "setup", "generation"]);
const prefixes = {
  upload: "mlib_",
  product: "prod_",
  avatar: "avt_",
  setup: "avscene_",
  generation: "",
};
type Source = z.infer<typeof sources>;
interface Selection {
  id: string;
  reference_key: string;
  source_type: Source;
  output_index?: number;
  product_snapshot?: {
    source: "product";
    source_id: string;
    media: { url: string; media_type: MediaKind }[];
  };
  source_id: string;
  slot_key: string;
  media_type: MediaKind;
  url: string;
}
const ref = z
  .object({
    url: z.string().min(1),
    material_id: z.string().startsWith("mlib_").optional(),
    reference_key: z.string().min(1).optional(),
    source_type: sources.optional(),
    source_id: z.string().min(1).optional(),
    output_index: z.number().int().nonnegative().optional(),
    product_urls: z.array(hostedURL).max(30).optional(),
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
      const {
        url,
        material_id,
        reference_key,
        source_type,
        source_id,
        output_index,
        product_urls,
        ...other
      } = parsed.data;
      if (
        (source_type || source_id) &&
        (!source_type || !source_id || material_id)
      )
        throw new Error(
          "Use either material_id or source_type and source_id together.",
        );
      const source = source_type ?? "upload";
      if (output_index !== undefined && source !== "generation")
        throw new Error("output_index requires a generated result.");
      if (product_urls && (source !== "product" || kind !== "image"))
        throw new Error("product_urls requires a product image.");
      if (source_id) {
        const prefix =
          source === "generation"
            ? kind === "image"
              ? "imgtask_"
              : "vidtask_"
            : prefixes[source];
        if (
          !source_id.startsWith(prefix) ||
          source_id === prefix ||
          (kind === "audio" && source !== "upload") ||
          ((source === "avatar" || source === "setup") && kind !== "image")
        )
          throw new Error(`Invalid Quick reference identity for ${slot}`);
      }
      const views = [...new Set([url, ...(product_urls ?? [])])];
      if (views.length > 30)
        throw new Error("A product supports at most 30 selected views.");
      const identity = source_id ?? material_id;
      if (identity && !hostedURL.safeParse(url).success)
        throw new Error(`Provide a hosted media URL for ${slot}.`);
      const cacheKey = `${kind}:${url}`;
      const saved = identity
        ? { id: identity, url }
        : (cached.get(cacheKey) ?? (await persist(url, kind)));
      if (!identity) cached.set(cacheKey, saved);
      const id = `${slot}-${list.length + 1}`;
      selected.push({
        id,
        reference_key: reference_key ?? id,
        source_type: source,
        ...(output_index !== undefined && { output_index }),
        ...(source === "product" && {
          product_snapshot: {
            source,
            source_id: saved.id,
            media: views.map((url) => ({
              url,
              media_type: kind,
            })),
          },
        }),
        source_id: saved.id,
        media_type: kind,
        slot_key: slot,
        url: saved.url,
      });
      list.push(
        typeof entry === "string" ||
          slot === "image_urls" ||
          slot === "image_mask_url"
          ? saved.url
          : { ...other, url: saved.url },
      );
    }
    inputs[slot] = Array.isArray(value) ? list : list[0];
  }
  // Resolve the picker keys against the original selection before renaming
  // anything. Different searches can each return a first result. The final
  // input order, not the search order or the order of mentions, sets its number.
  const tokenPattern = /@material:\[[^\]\r\n]+\]/g;
  const mentions = new Map<string, Selection>();
  for (const token of new Set(prompt.match(tokenPattern) ?? [])) {
    const matches = selected.filter(
      (s) => token === `@material:[${s.reference_key}]`,
    );
    if (matches.length !== 1 || matches[0].slot_key === "image_mask_url")
      throw new Error(
        "A prompt material must identify exactly one selected input.",
      );
    mentions.set(token, matches[0]);
  }

  // Keep legacy explicit keys for requests without a library picker reference.
  // Quick expands product extras after all primary inputs. A mask is separate.
  if (
    selected.some(
      (s) =>
        s.reference_key === s.source_id ||
        s.reference_key.startsWith(`${s.source_id}_`),
    )
  ) {
    const labels = { image: "Image", video: "Video", audio: "Audio" };
    const counts = { image: 0, video: 0, audio: 0 };
    const primaryImages = new Set<string>();
    const ordered = selected
      .slice()
      .sort(
        (a, b) =>
          Number(a.slot_key === "last_image_url") -
          Number(b.slot_key === "last_image_url"),
      );
    for (const asset of ordered) {
      if (asset.slot_key === "image_mask_url") continue;
      if (asset.slot_key === "image_urls" || asset.slot_key === "image_url") {
        if (primaryImages.has(asset.url))
          throw new Error("Use one reference per distinct image URL.");
        primaryImages.add(asset.url);
      }
      const kind = asset.media_type;
      asset.reference_key = `${labels[kind]} ${++counts[kind]}`;
    }
  }
  const bindings = Array.from(mentions.values(), (s) => ({
    token: `@material:[${s.reference_key}]`,
    material_id: s.id,
    source_id: s.source_id,
    reference_key: s.reference_key,
    url: s.url,
  }));
  const text = prompt.replace(tokenPattern, (token) => {
    const asset = mentions.get(token);
    return asset ? `@material:[${asset.reference_key}]` : token;
  });
  const required = Array.from(requiredSlots, (key) => {
    const items = selected.filter((s) => s.slot_key === key);
    if (!items[0]) throw new Error(`Missing required Quick media slot: ${key}`);
    return {
      key,
      accepts: [items[0].media_type],
      material_ids: items.map((s) => s.id),
      status: "valid",
    };
  });
  return {
    prompt: text,
    input_assets: assets ? inputs : undefined,
    selected_assets: selected,
    reference_bindings: bindings,
    required_slots: required,
  };
}
