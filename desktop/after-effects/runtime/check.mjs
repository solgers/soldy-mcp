import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectAE, contract } from "./adapter.mjs";

import manifest from "./package.json" with { type: "json" };

const operations = new Set([
  "comp.create",
  "comp.duplicate",
  "effect.add",
  "font.check_glyphs",
  "keyframe.set_batch",
  "keyframe.set_easing",
  "layer.bounds",
  "layer.create_footage",
  "layer.create_null",
  "layer.create_shape",
  "layer.create_text",
  "layer.duplicate",
  "layer.replace_source",
  "layer.set_anchor",
  "layer.set_parent",
  "layer.set_timing",
  "layer.set_track_matte",
  "mask.add",
  "mask.set_path",
  "mask.set_props",
  "project.import_file",
  "property.list",
  "render.add_to_queue",
  "render.list_templates",
  "render.set_output",
  "render.start",
  "render.status",
  "shape.add_fill",
  "shape.add_group",
  "shape.add_path",
  "shape.add_rect",
  "shape.add_stroke",
  "shape.add_trim_paths",
  "text.measure",
  "text.set_content",
  "text.set_style",
  "transform.set",
]);
const installed = process.argv[2] === "--installed";
const entry = installed
  ? join(process.argv[3], "server.mjs")
  : fileURLToPath(new URL("./server.mjs", import.meta.url));
const fields = {
  ae_catalog: ["category"],
  ae_project_info: ["instance"],
  ae_comp_info: ["nameOrId", "instance"],
  ae_layer_info: ["compNameOrId", "layerIndex", "instance"],
  ae_render_frame: [
    "compNameOrId",
    "time",
    "times",
    "outPath",
    "instance",
    "contract",
  ],
  ae_save_project: ["path", "instance", "contract"],
  ae_do: ["operation", "args", "instance", "contract"],
};
// AE runs ExtendScript. Modern JS formatters can silently break its parser.
const script = await readFile(join(dirname(entry), "compose.jsx"), "utf8");
assert.equal(script.split("SOLDY_SCENE").length, 2);
assert.doesNotMatch(script, /=>|,\s*\)|\b(?:const|let)\s+\w/);
const dir = await mkdtemp(join(tmpdir(), "soldy-ae-check-"));
async function probe(flag, env = {}, desktop = false) {
  const client = new Client({ name: "soldy-ae-check", version: "1" });
  const serverPath = desktop ? process.argv[2] : entry;
  const command = desktop ? process.argv[3] : process.execPath;
  const args = [serverPath];
  if (desktop) args.push("local", dir);
  if (flag && !desktop) args.push("--edit");
  try {
    await client.connect(
      new StdioClientTransport({
        command,
        args,
        env: { AE_MCP_RUNTIME_DIR: dir, ...env },
        stderr: "ignore",
      }),
    );
    const identity = client.getServerVersion();
    assert.equal(
      identity.name,
      desktop ? "soldy-desktop" : "soldy-after-effects",
    );
    const { tools } = await client.listTools();
    const call = (name, params = {}) =>
      client.callTool({ name, arguments: params });
    assert(!tools.some((tool) => tool.name.includes("skill")));
    if (!desktop) {
      assert((await call("ae_get_skill")).isError);
      assert.equal(identity.version, manifest.version);
    }
    if (desktop) {
      const state = JSON.parse((await call("desktop_status")).content[0].text);
      assert(state.blender);
      if (state.blender.installed && state.ffmpeg)
        assert(tools.some((tool) => tool.name === "blender_inspect_project"));
      assert(!tools.some((tool) => tool.name === "blender_model"));
      if (env.SOLDY_AE_RUNTIME === dir || !env.SOLDY_AE_RUNTIME) {
        assert.equal(state.afterEffects.connected, false);
        assert(!tools.some((t) => t.name.startsWith("ae_")));
        console.log("Blender status available without a compatible AE runtime");
        return;
      }
      assert.equal(state.afterEffects.contract, contract);
    }
    const data = (await call("ae_catalog")).structuredContent;
    assert.equal(data.contract, contract);
    assert.equal(data.upstreamVersion, "0.3.3");
    const writable = flag && env.AE_MCP_READONLY !== "1";
    assert.equal(data.mode, writable ? "edit" : "inspect");
    const expected = new Set(operations);
    if (writable && !desktop) expected.add("batch.run");
    const available = new Set(data.categories.flatMap((c) => c.operations));
    const toolNames = tools
      .filter((t) => t.name.startsWith("ae_"))
      .map((t) => t.name);
    assert(!toolNames.includes("ae_version_info"));
    for (const [name, params] of Object.entries(fields)) {
      const tool = tools.find((t) => t.name === name);
      if (!writable && ["ae_render_frame", "ae_save_project"].includes(name)) {
        assert(!tool);
        continue;
      }
      assert(tool, name);
      for (const param of params)
        assert(
          Object.hasOwn(tool.inputSchema.properties, param),
          `${name}.${param}`,
        );
    }
    for (const category of data.categories) {
      const detail = (await call("ae_catalog", { category: category.category }))
        .structuredContent.operations;
      assert.deepEqual(
        detail.map((o) => o.name),
        category.operations,
      );
      assert(
        detail.every((o) => expected.has(o.name) && (writable || o.readOnly)),
      );
    }
    if (writable) assert.deepEqual(available, expected);
    else assert(!available.has("comp.create"));
    // Rejected before dispatch. No active project or Adobe installation needed.
    for (const params of [
      { operation: "layer.bounds" },
      { contract: "soldy-ae/2", operation: "layer.bounds" },
    ]) {
      const result = await call("ae_do", params);
      assert(result.isError);
      assert.match(result.content[0].text, /contract/i);
    }
    for (const operation of [
      ...(writable && !desktop ? [] : ["batch.run"]),
      "eval.run",
      "command.execute",
      ...(writable ? [] : ["comp.create"]),
    ]) {
      const result = await call("ae_do", { contract, operation });
      assert(result.isError);
      assert.match(result.content[0].text, /unavailable/);
    }
    for (const name of [
      "ae_save_project",
      "ae_render_frame",
      "ae_version_info",
    ]) {
      assert((await call(name, {})).isError);
    }
    console.log(identity.name, data.mode, available.size, "allowed operations");
  } finally {
    await client.close();
  }
}
try {
  const bad = join(dir, "node_modules/@kumoproductions/mcp-aftereffects");
  await mkdir(bad, { recursive: true });
  await writeFile(
    join(bad, "package.json"),
    JSON.stringify({
      name: "@kumoproductions/mcp-aftereffects",
      version: "0.4.0",
    }),
  );
  await assert.rejects(
    connectAE(dir, process.execPath),
    /Incompatible AE runtime/,
  );
  await probe(false);
  await probe(true);
  await probe(true, { AE_MCP_READONLY: "1" });
  if (process.argv[2] && !installed) {
    await probe(false, {}, true);
    await probe(false, { SOLDY_AE_RUNTIME: dir }, true);
    await probe(
      false,
      { SOLDY_AE_RUNTIME: fileURLToPath(new URL(".", import.meta.url)) },
      true,
    );
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
