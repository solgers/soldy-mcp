import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { blender } from "./binary.mjs";

const dir = resolve(process.argv[2] ?? ".");
const root = mkdtempSync(join(tmpdir(), "soldy-live-check-"));
const client = new Client({ name: "gui-test", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [join(dir, "server.mjs"), "--edit", "--output", root],
  }),
);
const gui = spawn(
  blender,
  [
    "--factory-startup",
    "--disable-autoexec",
    "--offline-mode",
    "--python-exit-code",
    "1",
    "-P",
    join(import.meta.dirname, "check-live.py"),
    "--",
    join(dir, "soldy_live.py"),
    root,
  ],
  { stdio: "inherit", env: { ...process.env, PYTHONUNBUFFERED: "1" } },
);
async function until(fn) {
  for (let i = 0; i < 180; i++) {
    if (gui.exitCode !== null) throw Error("GUI closed");
    const value = await fn();
    if (value) return value;
    await wait(200);
  }
  throw Error("Timeout waiting for GUI");
}
async function control(action) {
  writeFileSync(join(root, action), "");
  await until(() => existsSync(join(root, `${action}.done`)));
}
async function call(name, args) {
  const r = await client.callTool({ name: `blender_${name}`, arguments: args });
  if (r.isError) throw Error(r.content[0].text);
  return JSON.parse(r.content[0].text);
}
const lookup = async () => {
  const found = await call("session", { action: "list" });
  return found.find((s) => s.pid === gui.pid);
};
try {
  const initial = await until(lookup);
  assert.equal(initial.live_edit, false);
  await assert.rejects(call("live_inspect", { session: initial.session }));
  await control("enable");
  const { session } = await until(lookup);
  const inspect = () => call("live_inspect", { session });
  const first = await inspect();
  let revision = first.revision;
  async function edit(step) {
    const changed = await call("live_edit", { session, revision, step });
    assert.notEqual(changed.revision, revision);
    revision = changed.revision;
    console.log(step.op, changed.count);
    return changed;
  }
  await edit({
    op: "add_primitive",
    name: "Mint",
    kind: "sphere",
    location: [2, 0, 0],
  });
  await assert.rejects(
    call("live_edit", {
      session,
      revision: first.revision,
      step: { op: "set_frame", frame: 9 },
    }),
  );
  await assert.rejects(edit({ op: "execute", code: "pass" }));
  await edit({ op: "set_material", name: "Mint", color: [0.1, 0.8, 0.3] });
  await edit({ op: "set_transform", name: "Mint", location: [3, 0, 0] });
  await control("undo");
  const state = await inspect();
  assert.notEqual(state.revision, revision);
  const obj = state.objects.find((o) => o.name === "Mint");
  assert.equal(obj.location[0], 2);
  assert.equal(obj.materials.length, 1);
  console.log("Undo OK");
  revision = state.revision;
  await edit({
    op: "insert_keyframe",
    name: "Mint",
    property: "location",
    frame: 1,
  });
  await edit({ op: "set_frame", frame: 5 });
  await edit({
    op: "add_camera",
    name: "Detail",
    location: [6, -5, 4],
    target: [0, 0, 0],
  });
  await edit({
    op: "add_light",
    name: "Soft",
    location: [1, 2, 4],
    type: "AREA",
    energy: 100,
  });
  await edit({ op: "set_active_camera", name: "Camera" });
  assert.equal((await inspect()).frame, 5);
  console.log((await call("screenshot", { session })).images);
  await call("session", { action: "snapshot", session });
  assert.equal((await call("get_scene_summary", {})).count, 6);
  await control("stop");
  await assert.rejects(inspect());
  await assert.rejects(edit({ op: "set_frame", frame: 10 }));
  console.log("Live window, snapshot and stop verified");
} finally {
  writeFileSync(join(root, "quit"), "");
  await client.close();
  if (gui.exitCode === null) setTimeout(() => gui.kill(), 4000).unref();
}
