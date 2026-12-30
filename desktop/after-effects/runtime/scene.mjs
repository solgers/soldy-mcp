import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

export const ffmpeg = process.env.SOLDY_FFMPEG || "/opt/homebrew/bin/ffmpeg";
export const aerender = "/Applications/Adobe After Effects 2027/aerender";
const num = z.number().finite().min(-30000).max(30000);
const xy = z.tuple([num, num]);
const col = z.string().regex(/^[0-9a-fA-F]{6}$/);
const name = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .refine((value) => Array.from(value).every((c) => c.charCodeAt(0) >= 32));
const time = z.number().min(0).max(30);
const points = z.array(xy).min(2).max(400);
const track = z
  .array(z.tuple([time, num]))
  .min(1)
  .max(600);
const layer = z.strictObject({
  name,
  parent: name.optional(),
  position: xy,
  pivot: xy.optional(),
  geometry: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("group") }),
    z.strictObject({ type: z.literal("ellipse"), size: xy }),
    z.strictObject({
      type: z.literal("rect"),
      size: xy,
      radius: num.optional(),
      widthFromPercent: name
        .describe(
          "Earlier static text layer containing a 0–100 percentage. Position becomes the left edge and size[0] the full width.",
        )
        .optional(),
    }),
    z.strictObject({ type: z.literal("path"), points, closed: z.boolean() }),
    z.strictObject({
      type: z.literal("text"),
      value: name,
      size: z.number().positive().max(1000),
      font: name,
      changes: z
        .array(z.tuple([time, name]))
        .max(600)
        .optional(),
    }),
  ]),
  fill: col.optional(),
  stroke: col.optional(),
  weight: z.number().positive().max(200).optional(),
  mask: points.optional(),
  linear: z.boolean().optional(),
  keys: z
    .strictObject({
      x: track.optional(),
      y: track.optional(),
      rotate: track.optional(),
      scale: track.optional(),
      alpha: track.optional(),
      reveal: track.optional(),
    })
    .optional(),
});
export const schema = z.strictObject({
  contract: z.literal("soldy-motion/1"),
  title: name.refine((value) => !value.startsWith("-")),
  background: col,
  width: z.int().min(64).max(3840),
  height: z.int().min(64).max(3840),
  fps: z.int().min(1).max(60),
  duration: time.positive(),
  previews: z.array(time).min(1).max(8),
  layers: z.array(layer).min(1).max(500),
});
export const sceneTool = {
  name: "ae_build_scene",
  description:
    "Build a NEW isolated editable composition in AE. Supply layers back to front, parents first. Position is local to the parent. Key tracks are absolute [seconds,value] pairs. Scale/alpha/reveal are percentages. Renders a silent movie and selected frames, saves and reopens a fresh AEP, then restores the clean project. No source code accepted.",
  inputSchema: z.toJSONSchema(schema),
};
export function validate(args) {
  const s = schema.parse(args);
  if (
    s.width % 2 ||
    s.height % 2 ||
    s.duration * s.fps < 1 ||
    s.width * s.height * s.duration * s.fps > 550000000
  )
    throw Error("Outside local preview budget");
  const used = new Set();
  const metrics = new Set();
  function check(t) {
    if (t >= s.duration) throw Error("Time outside composition");
  }
  for (const t of s.previews) check(t);
  for (const l of s.layers) {
    const g = l.geometry;
    if (used.has(l.name) || (l.parent && !used.has(l.parent)))
      throw Error("Invalid layer graph");
    used.add(l.name);
    if (
      g.type === "text" &&
      !g.changes &&
      /^\d+(?:\.\d+)?%$/.test(g.value) &&
      Number.parseFloat(g.value) <= 100
    )
      metrics.add(l.name);
    if (
      g.type === "rect" &&
      g.widthFromPercent &&
      !metrics.has(g.widthFromPercent)
    )
      throw Error("Expected an earlier percentage label");
    if (
      (g.type === "ellipse" || g.type === "rect") &&
      g.size.some((v) => v <= 0)
    )
      throw Error("Invalid size");
    if (l.keys?.reveal && g.type !== "path") throw Error("Reveal needs path");
    if (l.mask && l.mask.length < 3) throw Error("Incomplete mask");
    for (const list of [...Object.values(l.keys ?? {}), g.changes ?? []]) {
      let last = -1;
      for (const [t] of list) {
        check(t);
        if (t <= last) throw Error("Unsorted keys");
        last = t;
      }
    }
  }
  if (JSON.stringify(s).length > 1000000) throw Error("Scene too large");
  return s;
}
const run = promisify(execFile);
export async function compose(args, base, expected) {
  const scene = validate(args);
  if (!isAbsolute(base) || !isAbsolute(expected))
    throw Error("Absolute paths required");
  const original = await realpath(expected);
  const dir = await mkdtemp(join(await realpath(base), "take-"));
  const file = join(dir, "make.jsx");
  const template = await readFile(
    new URL("./compose.jsx", import.meta.url),
    "utf8",
  );
  const literal = JSON.stringify({ scene, dir, original }).replace(
    /[^\x20-\x7e]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  await writeFile(
    file,
    template.replace("/*SCENE*/null", () => literal),
    { flag: "wx", mode: 0o600 },
  );
  const apple =
    'on run argv\nset sourceText to read (POSIX file (item 1 of argv)) as «class utf8»\ntell application "Adobe After Effects 2027"\nwith timeout of 240 seconds\nDoScript sourceText\nend timeout\nend tell\nend run';
  try {
    await run("/usr/bin/osascript", ["-e", apple, file], { timeout: 250000 });
    const stdout = await readFile(join(dir, "status.txt"), "utf8");
    if (!stdout.trim().startsWith("OK ")) throw Error(stdout.slice(0, 450));
    const project = join(dir, "edit.aep");
    if (!(await stat(project)).size) throw Error("Empty project");
    const output = await renderTake(project, dir, scene);
    return { project, ...output, report: stdout.trim() };
  } catch (e) {
    throw Error(
      `Check ${dir} and AE before retrying. ${e.message.slice(0, 500)}`,
    );
  }
}

// Only render the project just created by this request. All destinations are
// inside the new directory; the client cannot supply a file or executable.
async function renderTake(project, dir, scene) {
  const raw = join(dir, "master.mov"),
    movie = join(dir, "review.mp4");
  const frames = scene.previews.map((_, i) => join(dir, `preview-${i}.png`));

  const options = { timeout: 180000, maxBuffer: 4000000 };
  await run(
    aerender,
    [
      "-project",
      project,
      "-comp",
      scene.title,
      "-OMtemplate",
      "Lossless",
      "-output",
      raw,
    ],
    options,
  );
  const ff = (args) =>
    run(ffmpeg, ["-nostdin", "-v", "error", "-n", ...args], options);
  await ff([
    "-i",
    raw,
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "15",
    "-movflags",
    "+faststart",
    movie,
  ]);
  for (const [i, t] of scene.previews.entries()) {
    await ff([
      "-ss",
      String(Math.floor(t * scene.fps) / scene.fps),
      "-i",
      movie,
      "-frames:v",
      "1",
      frames[i],
    ]);
  }
  for (const f of [movie, ...frames])
    if (!(await stat(f)).size) throw Error("Incomplete output");
  return { movie, frames };
}
