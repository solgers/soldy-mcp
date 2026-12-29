import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = mkdtempSync(join(tmpdir(), "soldy-polyhaven-"));
console.log(root);
const client = new Client({ name: "soldy-polyhaven-test", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [
      resolve(process.argv[2] ?? ".", "server.mjs"),
      "--assets",
      root,
      "--output",
      root,
      "--edit",
    ],
  }),
);
async function call(name, args = {}) {
  const reply = await client.callTool(
    { name: `blender_${name}`, arguments: args },
    undefined,
    { timeout: 300000 },
  );
  if (reply.isError) throw Error(reply.content[0].text);
  return JSON.parse(reply.content[0].text);
}
try {
  assert.deepEqual(await call("search_assets"), []);
  await assert.rejects(call("download_asset", { id: "../invalid" }));
  let revision = 0;
  for (const [type, id] of [
    ["models", "wooden_table_02"],
    ["textures", "brown_planks_03"],
    ["hdris", "venice_sunset"],
  ]) {
    const found = await call("search_assets", {
      query: id,
      source: "polyhaven",
      type,
      limit: 1,
    });
    assert.equal(found.results[0]?.id, id);
    const asset = await call("download_asset", { id });
    console.log(asset);
    const changed = await call(asset.tool.slice(8), {
      ...asset.args,
      revision,
      ...(type === "textures"
        ? { name: "Cube" }
        : type === "models"
          ? { offset: [0, 0, 0] }
          : { strength: 0.45 }),
    });
    assert.equal(changed.revision, ++revision);
    console.log(changed.blend, changed.result);
  }
  assert((await call("get_scene_summary")).count > 3);
  const staged = await call("batch", {
    revision,
    steps: [
      {
        op: "set_transform",
        name: "Cube",
        location: [0, 0, -0.06],
        scale: [4, 4, 0.06],
      },
      {
        op: "add_camera",
        name: "Product",
        location: [2.25, -2.8, 1.6],
        target: [0, 0, 0.42],
        lens: 53,
      },
      { op: "delete_object", name: "Light" },
    ],
  });
  console.log(staged.blend);
  const image = await call("render", { width: 960, height: 640, samples: 24 });
  assert(statSync(image.images[0]).size > 1000);
  console.log(image.images[0]);
} finally {
  await client.close();
}
