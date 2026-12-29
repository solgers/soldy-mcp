import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod/v4";
import { blender } from "./binary.mjs";

const schema = z.strictObject({
  color: z.enum(["coral", "mint", "amber"]),
  antenna: z.boolean(),
});
export const modelTool = {
  name: "blender_model",
  description:
    "Build an original toy robot in a new local scene and export GLB, Blender project and turntable",
  inputSchema: z.toJSONSchema(schema),
};
export function model(input, output = process.argv[3]) {
  const args = schema.parse(input);
  const cwd = mkdtempSync(resolve(output, "robot-"));
  const run = (command, argv) =>
    execFileSync(command, argv, { cwd, maxBuffer: 16000000, timeout: 1200000 });
  run(blender, [
    "-b",
    "--factory-startup",
    "--offline-mode",
    "--disable-autoexec",
    "--python-exit-code",
    "1",
    "-P",
    resolve(import.meta.dirname, "example.py"),
    "--",
    JSON.stringify(args),
    "3d",
  ]);
  run("ffmpeg", [
    "-v",
    "error",
    "-framerate",
    "20",
    "-i",
    "%04d.png",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "3d.mp4",
  ]);
  return {
    video: resolve(cwd, "3d.mp4"),
    blend: resolve(cwd, "3d.blend"),
    glb: resolve(cwd, "3d.glb"),
  };
}
