import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { z } from "zod/v4";
import { blender } from "./binary.mjs";

const list = z.array(z.string().min(1).max(128)).min(1).max(100);
const revision = z.number().int().nonnegative();
const fields = { revision, objects: list };
const schemas = {
  inspect_project: z.strictObject({}),
  "destruction-studio": z.strictObject({
    ...fields,
    impact: z.number().min(-10).max(10),
    seconds: z.number().int().min(2).max(6),
  }),
  "exploded-view": z.strictObject({
    ...fields,
    axis: z.enum(["X", "Y", "Z"]),
    gap: z.number().positive().max(10),
  }),
  "scene-builder": z.strictObject({
    ...fields,
    offset: z.tuple(
      Array.from({ length: 3 }, () => z.number().min(-100).max(100)),
    ),
    angle: z.number().min(-70).max(70),
  }),
  "cartoon-shaders": z.strictObject({
    ...fields,
    threshold: z.number().min(0.1).max(0.9),
    shadow: z.number().min(0.05).max(0.95),
  }),
};
export const projectTools = Object.entries(schemas).map(([name, s]) => ({
  name,
  description:
    name === "inspect_project"
      ? "Inspect the selected local Blender project and revision"
      : "Create an editable revision and silent preview from selected mesh names in the inspected project",
  inputSchema: z.toJSONSchema(s),
}));
let current = 0;
const legacy =
  process.argv[2] === "--blender" || process.argv[1]?.endsWith("local.mjs");
let source =
  legacy && process.argv[4] ? realpathSync(process.argv[4]) : undefined;
let output = process.argv[3];
export function configureProject(dir, file) {
  output = dir;
  original = file && realpathSync(file);
  if (original && !original.endsWith(".blend"))
    throw Error("Expected a trusted Blender project");
  source = original;
}
export function selection() {
  return { source, revision: current };
}
if (source && !source.endsWith(".blend"))
  throw Error("Select a trusted .blend file");
let original = source;
export function projectSelected() {
  return !!source;
}
export function selectProject(file = original) {
  source = file;
  current++;
  return { revision: current, selected: !!source };
}
export function project(name, input) {
  if (!source) throw Error("Select a Blender project or live snapshot");
  if (!Object.hasOwn(schemas, name)) throw Error("Unknown operation");
  const args = schemas[name].parse(input);
  const edit = name !== "inspect_project";
  if (edit && args.revision !== current)
    throw Error("Stale revision. Inspect again.");
  const dir = mkdtempSync(resolve(output, "revision-"));
  const run = (cmd, argv) => {
    const r = spawnSync(cmd, argv, {
      cwd: dir,
      encoding: "utf8",
      timeout: 1200000,
      maxBuffer: 16000000,
    });
    if (r.status !== 0) throw Error((r.stdout + r.stderr).slice(-700));
  };
  writeFileSync(
    resolve(dir, "request.json"),
    JSON.stringify({ name, ...args }),
  );

  const base = [
    "-b",
    "--factory-startup",
    "--disable-autoexec",
    "--offline-mode",
    "--python-exit-code",
    "1",
  ];
  const script = resolve(import.meta.dirname, "project.py");
  run(blender, [...base, source, "-P", script]);
  const response = () =>
    JSON.parse(readFileSync(resolve(dir, "scene.json"), "utf8"));
  if (!edit) return { revision: current, ...response() };
  const blend = resolve(dir, `${name}.blend`);
  writeFileSync(
    resolve(dir, "request.json"),
    JSON.stringify({ name: "inspect_project" }),
  );
  run(blender, [...base, blend, "-P", script]);
  const scene = response();
  const video = resolve(dir, `${name}.mp4`);
  run("ffmpeg", [
    "-v",
    "error",
    "-framerate",
    String(scene.fps),
    "-i",
    "%04d.png",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-movflags",
    "+faststart",
    video,
  ]);
  source = blend;
  current++;
  return { revision: current, blend, video, ...scene };
}
