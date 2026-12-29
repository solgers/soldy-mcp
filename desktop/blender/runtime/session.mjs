import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod/v4";
import { blender } from "./binary.mjs";
import { selectProject } from "./project.mjs";

const sharedRoot = process.platform === "win32" ? tmpdir() : "/tmp";
const schema = z.strictObject({
  action: z.enum(["check", "list", "launch", "snapshot", "background"]),
  session: z
    .string()
    .regex(/^soldy-live-[a-z0-9_-]{8}$/)
    .optional(),
});
export const sessionTool = {
  name: "blender_session",
  description:
    "Check background Blender, list opt-in live windows, launch a new one, select a snapshot by session or return to the original background file.",
  inputSchema: z.toJSONSchema(schema),
};
function list() {
  const sessions = [];
  for (const id of readdirSync(sharedRoot)) {
    if (!/^soldy-live-[a-z0-9_-]{8}$/.test(id)) continue;
    try {
      const path = join(sharedRoot, id);
      const st = lstatSync(path);
      if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
        continue;
      const status = join(path, "status.json");
      const attr = lstatSync(status);
      if (!attr.isFile() || Date.now() - attr.mtimeMs > 3500) continue;
      const info = JSON.parse(readFileSync(status, "utf8"));
      if (!info.background) sessions.push({ ...info, session: id });
    } catch {}
  }
  return sessions;
}
export async function session(input) {
  const { action, session: id } = schema.parse(input);
  if (action === "list") return list();
  if (action === "background") return selectProject();
  if (action === "check") {
    const r = spawnSync(
      blender,
      [
        "-b",
        "--factory-startup",
        "--disable-autoexec",
        "--offline-mode",
        "--python-exit-code",
        "1",
        "--python-expr",
        "import bpy,json;print('SOLDY '+json.dumps(dict(version=bpy.app.version_string,background=bpy.app.background,scene=bpy.context.scene.name)))",
      ],
      { encoding: "utf8", timeout: 30000 },
    );
    const line = r.stdout?.split("\n").find((l) => l.startsWith("SOLDY "));
    if (!line || r.status !== 0) throw Error("Blender check failed");
    return JSON.parse(line.slice(6));
  }
  if (action === "launch") {
    const proc = spawn(
      blender,
      [
        "--factory-startup",
        "--offline-mode",
        "--disable-autoexec",
        "-P",
        join(import.meta.dirname, "soldy_live.py"),
      ],
      { detached: true, stdio: "ignore" },
    );
    proc.unref();
    for (let i = 0; i < 80; i++) {
      await new Promise((done) => setTimeout(done, 250));
      const window = list().find((s) => s.pid === proc.pid);
      if (window) return window;
      if (proc.exitCode !== null) break;
    }
    throw Error("No confirmed window. List sessions before retrying.");
  }
  if (!id || !list().some((s) => s.session === id))
    throw Error("Select a current shared session");
  const path = join(sharedRoot, id);
  const result = join(path, "result");
  if (existsSync(result)) unlinkSync(result);
  writeFileSync(join(path, "snapshot"), "", { flag: "wx" });
  for (let i = 0; i < 120; i++) {
    await new Promise((done) => setTimeout(done, 250));
    if (!existsSync(result)) continue;
    const file = readFileSync(result, "utf8");
    if (
      !/^[a-f0-9]{32}\.blend$/.test(file) ||
      !lstatSync(join(path, file)).isFile()
    )
      throw Error("Invalid copy");
    return selectProject(join(path, file));
  }
  throw Error("Snapshot timed out. Inspect the sharing panel.");
}

export async function view(id, axis) {
  if (!list().some((s) => s.session === id))
    throw Error("Select a shared viewport");
  const base = join(sharedRoot, id, `view-${randomUUID()}`);
  writeFileSync(`${base}.tmp`, JSON.stringify(axis), { flag: "wx" });
  renameSync(`${base}.tmp`, `${base}.json`);
  for (let i = 0; i < 40; i++) {
    await new Promise((done) => setTimeout(done, 250));
    if (existsSync(`${base}.failed`)) throw Error("No available 3D viewport");
    if (existsSync(`${base}.done`))
      return axis === "capture" ? { images: [`${base}.png`] } : { axis };
  }
  if (existsSync(`${base}.json`)) unlinkSync(`${base}.json`);
  throw Error("Viewport timed out");
}

export async function live(request) {
  const id = request.session;
  if (!list().some((s) => s.session === id && s.live_edit === true))
    throw Error("Choose a window with Start live editing enabled");
  const base = join(sharedRoot, id, `live-${randomUUID()}`);
  const file = `${base}.json`;
  const reply = `${base}.reply`;
  writeFileSync(`${base}.tmp`, JSON.stringify(request), {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(`${base}.tmp`, file);
  for (let i = 0; i < 100; i++) {
    await new Promise((done) => setTimeout(done, 100));
    if (!existsSync(reply)) continue;
    const data = JSON.parse(readFileSync(reply, "utf8"));
    unlinkSync(reply);
    if (data.error) throw Error(data.error);
    return { session: id, ...data };
  }
  try {
    unlinkSync(file);
  } catch {}
  throw Error("Window unavailable or busy. Inspect before retrying.");
}
