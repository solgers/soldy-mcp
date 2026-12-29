import { execFile } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod/v4";
import { blender, ffmpeg } from "./binary.mjs";
import { selection, selectProject } from "./project.mjs";

const num = z.number().min(-1e6).max(1e6);
const positive = z.number().positive().max(1e5);
const vec = z.tuple([num, num, num]);
const str = z.string().min(1).max(128);
const name = { name: str };
const place = { ...name, location: vec };
const unit = z.number().min(0).max(1);
const frame = z.number().int().min(0).max(100000);
const asset = str.regex(/^[a-zA-Z0-9][a-zA-Z0-9_. -]*$/);
const color = z.tuple([unit, unit, unit]);
const size = z.number().int().min(64).max(2048);
const strict = z.strictObject;
const defs = {
  get_scene_summary: [
    "Read the current revision, scene, camera, frame range and object counts.",
    {},
  ],
  inspect: [
    "Inspect object transforms, hierarchy, dimensions, materials and mesh statistics.",
    { limit: z.number().int().min(1).max(500).default(100) },
  ],
  get_object: ["Inspect one named scene object.", name],
  new_project: ["Start a fresh empty scene in a new file.", {}],
  save_project: ["Save a new editable copy and select it.", {}],
  add_primitive: [
    "Add a unit mesh. Optional size is XYZ dimensions.",
    {
      ...place,
      kind: z.enum([
        "cube",
        "plane",
        "sphere",
        "icosphere",
        "cylinder",
        "cone",
        "torus",
        "monkey",
      ]),
      size: vec.optional(),
    },
  ],
  delete_object: ["Remove one object from the next copy.", name],
  set_transform: [
    "Set location, radians and scale of one object.",
    {
      ...name,
      location: vec.optional(),
      rotation: vec.optional(),
      scale: vec.optional(),
    },
  ],
  set_material: [
    "Replace the first material slot with a Principled material, using linear RGB.",
    {
      ...name,
      color,
      metallic: unit.default(0),
      roughness: unit.default(0.45),
    },
  ],
  add_light: [
    "Add a light at the specified position.",
    {
      ...place,
      type: z.enum(["AREA", "POINT", "SUN", "SPOT"]),
      energy: positive,
      color: color.optional(),
      target: vec.optional(),
    },
  ],
  add_camera: [
    "Create and activate a camera aimed at a target.",
    { ...place, target: vec, lens: positive.default(45) },
  ],
  set_active_camera: ["Select the named camera.", name],
  set_frame: ["Set timeline position.", { frame }],
  insert_keyframe: [
    "Key the current or supplied object channel value at frame.",
    {
      ...name,
      property: z.enum(["location", "rotation_euler", "scale"]),
      frame,
      value: vec.optional(),
    },
  ],
  room: [
    "Create a floor, walls and optional ceiling. Origin is the floor center.",
    {
      ...name,
      origin: vec,
      width: positive,
      depth: positive,
      height: positive,
      thickness: positive.default(0.12),
      ceiling: z.boolean().default(false),
      walls: z
        .array(z.enum(["north", "south", "east", "west"]))
        .max(4)
        .default(["north", "west", "east"]),
    },
  ],
  sculpt: [
    "Displace mesh vertices in local space using a smooth radial falloff.",
    { ...name, center: vec, radius: positive, strength: num, direction: vec },
  ],
  prepare_mesh: [
    "Create a mesh copy with optional decimation and smart UVs.",
    {
      ...name,
      output: str,
      ratio: z.number().positive().max(1).default(1),
      unwrap: z.boolean().default(true),
    },
  ],
  rig: [
    "Create an armature with ordered bones. Parent names must refer to earlier bones.",
    {
      ...name,
      bones: z
        .array(
          strict({ ...name, head: vec, tail: vec, parent: str.optional() }),
        )
        .min(1)
        .max(128),
    },
  ],
  joint: [
    "Group objects under an animated pivot, using radians for hinges.",
    {
      ...name,
      objects: z.array(str).min(1).max(100),
      pivot: vec,
      type: z.enum(["hinge", "slider"]),
      axis: z.enum(["X", "Y", "Z"]),
      keys: z
        .array(strict({ frame, value: num }))
        .min(1)
        .max(100),
    },
  ],
  set_environment: [
    "Set and pack an EXR environment map from --assets.",
    {
      file: asset.regex(/\.exr$/i),
      strength: z.number().min(0).max(100).default(1),
    },
  ],
  import_model: [
    "Import a trusted GLB, OBJ or STL from --assets.",
    { file: asset.regex(/\.(glb|obj|stl)$/i), offset: vec.optional() },
  ],
  apply_maps: [
    "Apply and pack local PBR images to a mesh material.",
    {
      ...name,
      base_color: asset,
      roughness: asset.optional(),
      metallic: asset.optional(),
      normal: asset.optional(),
    },
  ],
  render_animation: [
    "Render up to 240 consecutive frames to H.264 MP4 using FFmpeg.",
    {
      start: frame,
      end: frame,
      width: size.default(640),
      height: size.default(360),
      samples: z.number().int().min(1).max(128).default(4),
    },
  ],
  render: [
    "Render a Cycles PNG with the active camera.",
    {
      frame: frame.optional(),
      width: size.default(640),
      height: size.default(360),
      samples: z.number().int().min(1).max(128).default(4),
    },
  ],
  look: [
    "Render up to six PNG previews at specified frames and camera angles.",
    {
      frames: z.array(frame).min(1).max(6),
      angles: z.array(num).min(1).max(6).default([0]),
      target: vec.default([0, 0, 0]),
      width: size.default(480),
      height: size.default(320),
    },
  ],
  export: [
    "Export selected objects or the scene as GLB, including optional animation.",
    {
      objects: z.array(str).min(1).max(200).optional(),
      animation: z.boolean().default(true),
    },
  ],
  validate_export: [
    "Check selected meshes before export against a triangulated budget, UV and animation requirements.",
    {
      max_triangles: z.number().int().positive().optional(),
      require_uv: z.boolean().default(false),
      require_animation: z.boolean().default(false),
      objects: z.array(str).min(1).max(200).optional(),
    },
  ],
  execute: [
    "Run Python with the user's full local permissions. Only run reviewed code explicitly approved for this project.",
    { code: z.string().min(1).max(64000) },
  ],
};
const queries = new Set([
  "get_scene_summary",
  "inspect",
  "get_object",
  "validate_export",
]);
const derived = new Set(["look", "render_animation", "render", "export"]);
const ops = Object.entries(defs).map(([op, [description, fields]]) => ({
  op,
  description,
  fields,
  write: !queries.has(op) && !derived.has(op),
}));
export const liveStep = z.discriminatedUnion(
  "op",
  ops
    .filter((t) =>
      [
        "add_primitive",
        "add_light",
        "add_camera",
        "set_active_camera",
        "set_frame",
        "set_transform",
        "set_material",
        "insert_keyframe",
      ].includes(t.op),
    )
    .map((t) => strict({ op: z.literal(t.op), ...t.fields })),
);
const variants = ops
  .filter(
    (t) =>
      t.write && !["execute", "new_project", "save_project"].includes(t.op),
  )
  .map((t) => strict({ op: z.literal(t.op), ...t.fields }));
ops.push({
  op: "batch",
  description:
    "Apply ordered edits to one copy. A failed step leaves the previous revision selected.",
  fields: {
    steps: z.array(z.discriminatedUnion("op", variants)).min(1).max(100),
  },
  write: true,
});
export const operations = ops.map((t) => ({
  ...t,
  schema: strict({
    ...t.fields,
    ...(t.write ? { revision: z.number().int().nonnegative() } : {}),
    async: z.boolean().default(false),
  }),
}));
export function assetPath(root, file) {
  if (!root) throw Error("Configure --assets first");
  const base = realpathSync(root);
  const path = realpathSync(join(base, asset.parse(file)));
  if (dirname(path) !== base || !statSync(path).isFile())
    throw Error("Asset outside selected directory");
  return path;
}
export function assets(root, query) {
  if (!root) throw Error("Configure --assets first");
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (x) =>
        x.isFile() &&
        asset.safeParse(x.name).success &&
        /\.(blend|glb|stl|obj|png|jpe?g|exr|webp)$/i.test(x.name) &&
        x.name.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 100)
    .map((x) => x.name);
}
export async function operate(t, input, options) {
  const { source, revision } = selection();
  if (t.write && input.revision !== revision)
    throw Error("Stale revision. Inspect again.");
  if (
    t.op === "render_animation" &&
    (!ffmpeg || input.end < input.start || input.end - input.start >= 240)
  )
    throw Error("Requires FFmpeg and 1-240 frames");
  const request = { ...structuredClone(input), op: t.op };
  for (const step of request.steps ?? [request]) {
    if (step.op === "import_model" || step.op === "set_environment")
      step.file = assetPath(options.assets, step.file);
    if (step.op === "apply_maps")
      for (const field of ["base_color", "normal", "metallic", "roughness"]) {
        if (!step[field]) continue;
        if (!/\.(png|jpe?g|webp|exr)$/i.test(step[field]))
          throw Error("Expected an image");
        step[field] = assetPath(options.assets, step[field]);
      }
  }
  const cwd = mkdtempSync(join(options.output, "scene-"));
  writeFileSync(join(cwd, "request.json"), JSON.stringify(request), {
    mode: 0o600,
  });
  const argv = [
    "-b",
    "--factory-startup",
    "--disable-autoexec",
    "--offline-mode",
    "--python-exit-code",
    "1",
  ];
  if (source && t.op !== "new_project") argv.push(source);
  try {
    await promisify(execFile)(
      blender,
      [...argv, "-P", join(import.meta.dirname, "operations.py")],
      { cwd, timeout: 1200000, maxBuffer: 16000000 },
    );
  } catch (e) {
    throw Error(
      e.stdout
        ?.split("\n")
        .find((l) => l.startsWith("SOLDY_ERROR "))
        ?.slice(13, 400) ??
        "Blender failed or timed out. The last revision was retained.",
    );
  }
  const data = JSON.parse(readFileSync(join(cwd, "reply.json"), "utf8"));
  if (t.op === "render_animation") {
    await promisify(execFile)(
      ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-framerate",
        String(data.fps),
        "-start_number",
        String(input.start),
        "-i",
        "frame-%04d.png",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        "-movflags",
        "+faststart",
        "animation.mp4",
      ],
      { cwd, timeout: 120000 },
    );
    data.video = join(cwd, "animation.mp4");
  }
  if (t.write) {
    if (selection().revision !== revision)
      throw Error("Project changed during edit");
    const file = join(cwd, "scene.blend");
    if (!statSync(file).size) throw Error("Empty project");
    data.blend = file;
    selectProject(file);
  }
  return {
    ...data,
    revision: selection().revision,
    project: selection().source && basename(selection().source),
  };
}
