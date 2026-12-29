import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

function locate(name) {
  const filename = process.platform === "win32" ? `${name}.exe` : name;
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, filename))
    .find(existsSync);
}
const mac = "/Applications/Blender.app/Contents/MacOS/Blender";
export const blender =
  process.env.BLENDER_EXECUTABLE ||
  (process.platform === "darwin" && existsSync(mac) ? mac : locate("blender"));
export const ffmpeg = locate("ffmpeg");
