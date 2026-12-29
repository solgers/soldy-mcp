import { createHash, randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import manifest from "./package.json" with { type: "json" };

const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const types = ["hdris", "textures", "models"];
const api = "https://api.polyhaven.com";
const origin = "Poly Haven (CC0)";
async function fetchBytes(url, max) {
  const r = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    headers: {
      "User-Agent": `SoldyBlender/${manifest.version} (https://soldy.ai; Blender asset browser)`,
    },
  });
  if (!r.ok) throw Error(`Poly Haven returned HTTP ${r.status}`);
  let size = 0;
  const chunks = [];
  for await (const chunk of r.body) {
    size += chunk.length;
    if (size > max) throw Error("Poly Haven size limit exceeded");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function meta(path) {
  return JSON.parse((await fetchBytes(api + path, 16 * 1024 ** 2)).toString());
}
let cache;
async function catalog() {
  if (!cache || Date.now() > cache.expires)
    cache = { entries: await meta("/assets"), expires: Date.now() + 600000 };
  return cache.entries;
}
export async function search({ query, type, limit }) {
  const terms = query.toLowerCase().split(/[\s_-]+/);
  const results = [];
  for (const [id, a] of Object.entries(await catalog())) {
    if (
      !idSchema.safeParse(id).success ||
      !types[a.type] ||
      (type && type !== types[a.type])
    )
      continue;
    const text = [id, a.name, ...(a.categories ?? []), ...(a.tags ?? [])]
      .join(" ")
      .replaceAll("_", " ")
      .toLowerCase();
    if (terms.every((t) => text.includes(t)))
      results.push({
        id,
        name: a.name,
        type: types[a.type],
        url: `https://polyhaven.com/a/${id}`,
      });
  }
  return {
    source: origin,
    results: results
      .sort((a, b) => Number(b.id === query) - Number(a.id === query))
      .slice(0, limit),
  };
}
export function checkedURL(value) {
  const url = new URL(value);
  if (
    url.origin !== "https://dl.polyhaven.org" ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/file/ph-assets/")
  )
    throw Error("Unexpected Poly Haven CDN");
  return url;
}
export function packModel(doc, files) {
  if (
    doc.buffers?.length !== 1 ||
    !doc.bufferViews ||
    doc.asset?.version !== "2.0"
  )
    throw Error("Unsupported glTF layout");
  const parts = [];
  let size = 0;
  function append(ref) {
    const data = files.get(ref);
    if (!data) throw Error("Unknown glTF dependency");
    const offset = size;
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    size += data.length + pad;
    return { buffer: 0, byteOffset: offset, byteLength: data.length };
  }
  if (append(doc.buffers[0].uri).byteLength !== doc.buffers[0].byteLength)
    throw Error("Invalid mesh length");
  for (const img of doc.images ?? []) {
    if (!/\.(jpe?g|png)$/i.test(img.uri)) throw Error("Unsupported image");
    img.mimeType = /\.png$/i.test(img.uri) ? "image/png" : "image/jpeg";
    img.bufferView = doc.bufferViews.push(append(img.uri)) - 1;
    delete img.uri;
  }
  doc.buffers = [{ byteLength: size }];
  const json = Buffer.from(
    JSON.stringify(doc, (key, value) => {
      if (key === "uri") throw Error("External references not supported");
      return value;
    }),
  );
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(padded);
  const words = (...values) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => {
      bytes.writeUInt32LE(v, i * 4);
    });
    return bytes;
  };
  return Buffer.concat([
    words(0x46546c67, 2, 28 + padded.length + size, padded.length, 0x4e4f534a),
    padded,
    words(size, 0x004e4942),
    ...parts,
  ]);
}
export async function download(root, { id, resolution }) {
  if (!root) throw Error("Configure --assets with a writable directory first");
  const entries = await catalog();
  if (!Object.hasOwn(entries, id)) throw Error("Unknown Poly Haven ID");
  const type = types[entries[id].type];
  const manifest = await meta(`/files/${id}`);
  let remaining = 128 * 1024 ** 2;
  async function get(entry) {
    if (
      !entry ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 1 ||
      entry.size > remaining
    )
      throw Error("Unavailable resolution or exceeds 128 MiB");
    remaining -= entry.size;
    const data = await fetchBytes(checkedURL(entry.url), entry.size);
    if (
      data.length !== entry.size ||
      createHash("md5").update(data).digest("hex") !== entry.md5
    )
      throw Error("Poly Haven checksum mismatch");
    return data;
  }
  const files = {};
  if (type === "models") {
    const model = manifest.gltf?.[resolution]?.gltf;
    const doc = JSON.parse((await get(model)).toString());
    const refs = Object.entries(model.include ?? {});
    if (refs.length > 64) throw Error("Too many dependencies");
    const dependencies = new Map();
    for (const [ref, entry] of refs) dependencies.set(ref, await get(entry));
    files.file = ["glb", packModel(doc, dependencies)];
  } else if (type === "textures") {
    for (const [key, channel] of Object.entries({
      base_color: "Diffuse",
      roughness: "Rough",
      normal: "nor_gl",
      metallic: "Metal",
    })) {
      const entry = manifest[channel]?.[resolution]?.jpg;
      if (entry || key === "base_color") files[key] = ["jpg", await get(entry)];
    }
  } else if (type === "hdris")
    files.file = ["exr", await get(manifest.hdri?.[resolution]?.exr)];
  else throw Error("Unsupported asset");
  const args = {};
  const created = [];
  const prefix = `ph-${id}-${resolution}-${randomUUID().slice(0, 8)}`;
  try {
    for (const [key, [suffix, data]] of Object.entries(files)) {
      const name = `${prefix}-${key}.${suffix}`;
      const path = join(root, name);
      await writeFile(path, data, { flag: "wx", mode: 0o600 });
      created.push(path);
      args[key] = name;
    }
  } catch (e) {
    await Promise.allSettled(created.map((path) => unlink(path)));
    throw e;
  }
  return {
    source: origin,
    url: `https://polyhaven.com/a/${id}`,
    type,
    tool: {
      models: "blender_import_model",
      textures: "blender_apply_maps",
      hdris: "blender_set_environment",
    }[type],
    args,
  };
}
export const searchSchema = z.strictObject({
  query: z.string().max(128).default(""),
  source: z.enum(["local", "polyhaven"]).default("local"),
  type: z.enum(types).optional(),
  limit: z.number().int().min(1).max(50).default(12),
});
export const downloadSchema = z.strictObject({
  id: idSchema,
  resolution: z.enum(["1k", "2k", "4k"]).default("1k"),
});
