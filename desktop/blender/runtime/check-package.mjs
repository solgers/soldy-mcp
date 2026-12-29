import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const { checkedURL, packModel } = await import(
  pathToFileURL(resolve(process.argv[2], "polyhaven.mjs")).href
);
for (const url of [
  "http://dl.polyhaven.org/file/ph-assets/test",
  "https://dl.polyhaven.org.example.org/file/ph-assets/test",
  "https://dl.polyhaven.org/file/ph-assets/../private",
])
  assert.throws(() => checkedURL(url));
assert.throws(() =>
  packModel(
    { asset: { version: "2.0" }, buffers: [{ uri: "bad" }], bufferViews: [] },
    new Map(),
  ),
);
const root = mkdtempSync(join(tmpdir(), "soldy-blender-qa-"));
const entry = resolve(process.argv[2], "server.mjs");
const passed = new Set();
async function test(flags, run) {
  const client = new Client({ name: "soldy-qa", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [entry, "--output", root, "--assets", root, ...flags],
    }),
  );
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    console.log(flags.join(" ") || "read-only", tools.length);
    const call = async (name, args = {}) => {
      const r = await client.callTool(
        { name: `blender_${name}`, arguments: args },
        undefined,
        { timeout: 240000 },
      );
      if (r.isError) throw Error(r.content[0].text);
      passed.add(name);
      const text = r.content[0].text;
      if (name === "get_skill") return text;
      const data = JSON.parse(text);
      if (data.images) assert.equal(r.content.length, 1 + data.images.length);
      return data;
    };
    await run(call, tools);
  } finally {
    await client.close();
  }
}
await test([], async (call, tools) => {
  assert(
    !tools.includes("blender_execute") && !tools.includes("blender_batch"),
  );
  await assert.rejects(call("delete_object", { name: "Cube", revision: 0 }));
  assert(!tools.includes("blender_live_edit"));
  assert(!tools.includes("blender_download_asset"));
  await assert.rejects(call("session", { action: "launch" }));
  assert((await call("health")).factory.background);
  const names = await call("list_skills");
  assert.equal(names.length, 6);
  for (const name of names)
    assert((await call("get_skill", { command: `/${name}` })).includes(name));
  await assert.rejects(call("get_skill", { command: "../other" }));
  await assert.rejects(call("open_project", { file: "../bad.blend" }));
  assert.equal((await call("get_scene_summary")).count, 3);
});
await test(["--edit"], async (call, tools) => {
  assert(!tools.includes("blender_execute"));
  await assert.rejects(call("execute", { code: "print(1)", revision: 0 }));
  let revision = (await call("new_project", { revision: 0 })).revision;
  const write = async (name, params = {}) => {
    const result = await call(name, { ...params, revision });
    assert.equal(result.revision, revision + 1);
    revision = result.revision;
    return result;
  };
  assert(tools.includes("blender_live_edit"));
  assert(tools.includes("blender_download_asset"));
  await assert.rejects(call("download_asset", { id: "../escape" }));
  await assert.rejects(
    call("download_asset", { id: "valid", url: "https://example.org" }),
  );
  const steps = [
    {
      op: "add_primitive",
      kind: "icosphere",
      name: "Pearl",
      location: [0, 0, 1],
    },
    { op: "set_material", name: "Pearl", color: [0.02, 0.62, 0.45] },
    { op: "set_transform", name: "Pearl", scale: [0.8, 0.8, 0.8] },
    {
      op: "add_light",
      name: "Key",
      type: "AREA",
      location: [1, -3, 6],
      energy: 700,
      target: [0, 0, 0],
    },
    { op: "add_camera", name: "Lens", location: [5, -6, 4], target: [0, 0, 1] },
    { op: "set_active_camera", name: "Lens" },
    {
      op: "room",
      name: "Room",
      origin: [0, 0, 0],
      width: 12,
      depth: 12,
      height: 3,
      walls: ["north"],
    },
    {
      op: "insert_keyframe",
      name: "Pearl",
      property: "location",
      frame: 1,
      value: [0, 0, 1],
    },
    {
      op: "insert_keyframe",
      name: "Pearl",
      property: "location",
      frame: 20,
      value: [0, 0, 2],
    },
    { op: "set_frame", frame: 1 },
  ];
  await call("record", { action: "start" });
  const first = await write("batch", { steps });
  assert.equal(
    (await call("record", { action: "stop" })).steps.length,
    steps.length,
  );
  const bytes = readFileSync(first.blend);
  await assert.rejects(call("batch", { revision: 0, steps }), /Stale/);
  await assert.rejects(
    call("batch", {
      revision,
      steps: [
        { op: "delete_object", name: "Pearl" },
        { op: "delete_object", name: "Missing" },
      ],
    }),
  );
  assert.equal((await call("get_object", { name: "Pearl" })).name, "Pearl");
  assert.equal((await call("inspect")).objects.length, 5);
  await assert.rejects(call("render_animation", { start: 1, end: 241 }));
  const movie = await call("render_animation", {
    start: 1,
    end: 3,
    width: 320,
    height: 180,
    samples: 2,
  });
  assert.equal(readFileSync(movie.video).toString("ascii", 4, 8), "ftyp");
  const image = await call("render", { width: 320, height: 180, samples: 2 });
  copyFileSync(image.images[0], join(root, "base.png"));
  const job = await call("look", {
    frames: [1, 20],
    angles: [0, 30],
    async: true,
  });
  assert.equal(job.state, "running");
  await assert.rejects(call("save_project", { revision }), /busy/i);
  let state;
  do {
    await new Promise((r) => setTimeout(r, 300));
    state = await call("job_status", { job_id: job.job_id });
  } while (state.state === "running");
  assert.equal(state.state, "completed", state.error);
  assert.equal(state.result.images.length, 4);
  const validate = await call("validate_export", {
    objects: ["Pearl"],
    require_animation: true,
    max_triangles: 10000,
  });
  assert(validate.valid);
  assert(!(await call("validate_export", { max_triangles: 1 })).valid);
  const exported = await call("export", { objects: ["Pearl"] });
  copyFileSync(exported.glb, join(root, "pearl.glb"));
  assert(
    (await call("search_assets", { query: "pearl" })).includes("pearl.glb"),
  );
  assert(existsSync((await call("copy_asset", { file: "pearl.glb" })).path));
  await write("batch", {
    steps: [
      { op: "apply_maps", name: "Pearl", base_color: "base.png" },
      {
        op: "sculpt",
        name: "Pearl",
        center: [0, 0, 1],
        direction: [0, 0, 1],
        radius: 1,
        strength: 0.2,
      },
      { op: "prepare_mesh", name: "Pearl", output: "Draft", ratio: 0.8 },
      {
        op: "rig",
        name: "Arm",
        bones: [
          { name: "Base", head: [0, 0, 0], tail: [0, 0, 1] },
          { name: "Tip", parent: "Base", head: [0, 0, 1], tail: [0, 1, 1] },
        ],
      },
      {
        op: "joint",
        name: "Lift",
        objects: ["Draft"],
        type: "slider",
        pivot: [0, 0, 0],
        axis: "Z",
        keys: [
          { frame: 1, value: 0 },
          { frame: 10, value: 1 },
        ],
      },
      { op: "import_model", file: "pearl.glb" },
      { op: "delete_object", name: "Room.floor" },
    ],
  });
  assert.equal((await call("get_object", { name: "Draft" })).parent, "Lift");
  assert.equal((await call("get_object", { name: "Arm" })).type, "ARMATURE");
  const saved = await write("save_project");
  copyFileSync(saved.blend, join(root, "saved.blend"));
  await call("open_project", { file: "saved.blend" });
  assert((await call("inspect_project")).meshes.length >= 3);
  assert.deepEqual(readFileSync(first.blend), bytes);
  console.log("batch checks", steps.map((x) => x.op).join(","), root);
});
await test(["--edit", "--allow-python"], async (call) => {
  const result = await call("execute", {
    revision: 0,
    code: "result = bpy.app.background",
  });
  assert.equal(result.result, true);
});
if (process.argv.includes("--launch"))
  await test(["--edit"], async (call) => {
    const { session, background } = await call("session", { action: "launch" });
    assert.equal(background, false);
    await call("viewport", { session, axis: "FRONT" });
    const capture = await call("screenshot", { session });
    assert.equal(readFileSync(capture.images[0])[0], 137);
    await call("session", { action: "snapshot", session });
    assert.equal((await call("get_scene_summary")).count, 3);
  });
console.log("verified", Array.from(passed).join(","));
