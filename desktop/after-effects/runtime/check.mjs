import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectAE, contract } from "./adapter.mjs";
import manifest from "./package.json" with { type: "json" };
import { readSource } from "./skills.mjs";

const guide = await readFile(
  new URL(
    "../skills/use-after-effects/references/connector.md",
    import.meta.url,
  ),
  "utf8",
);
const operations = new Set(
  [...guide.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1]),
);
assert(guide.includes(contract));
assert(operations.has("comp.create"));
const installed = process.argv[2] === "--installed";
const entry = installed
  ? join(process.argv[3], "server.mjs")
  : fileURLToPath(new URL("./server.mjs", import.meta.url));
async function checkGuide(call) {
  const expected = await readSource();
  const index = JSON.parse((await call("ae_get_skill")).content[0].text);
  assert.equal(index.version, manifest.version);
  assert.equal(index.skills.length, 7);
  const seen = new Set();
  for (const { command, files } of index.skills) {
    for (const file of [undefined, ...files]) {
      const key = `${command.slice(1)}/${file ?? "SKILL.md"}`;
      const result = await call("ae_get_skill", { command, file });
      assert(!result.isError);
      assert.equal(result.content[0].text, expected[key], key);
      seen.add(key);
    }
  }
  assert.equal(index.guides.length, 11);
  for (const { name, references } of index.guides) {
    for (const reference of [undefined, ...references]) {
      const key = `${name}/${reference ?? "SKILL.md"}`;
      const result = await call("ae_get_skill", { name, reference });
      assert(!result.isError, key);
      assert.equal(result.content[0].text, expected[key], key);
      seen.add(key);
    }
  }
  const rig = index.guides.find((g) => g.name === "ae-clean-rig");
  assert.equal(rig.references.length, 42);
  const main = expected["ae-clean-rig/SKILL.md"];
  for (const ref of rig.references) assert(main.includes(ref), ref);
  for (const { name } of index.guides)
    if (
      name !== "ae-clean-rig" &&
      name !== "ae-cleanup" &&
      name !== "ae-matte-painting"
    )
      assert(main.includes(name), name);
  for (const { command } of index.skills) {
    const body = expected[`${command.slice(1)}/SKILL.md`];
    const guide =
      command === "/shot-cleanup"
        ? "ae-cleanup"
        : command === "/shot-composer"
          ? "ae-matte-painting"
          : "ae-clean-rig";
    assert(body.includes(JSON.stringify({ name: guide })), command);
  }
  assert.deepEqual(seen, new Set(Object.keys(expected)));
  for (const args of [
    { command: "/unknown" },
    { name: "ae-clean-rig", reference: "../package.json" },
    { name: "ae-clean-rig", reference: "overview.md" },
    { name: "ae-cleanup", reference: "references/13-localization.md" },
    { name: "ae-clean-rig", file: "references/render.md" },
    { command: "/use-after-effects", name: "ae-clean-rig" },
    { reference: "references/01-construction.md" },
    { name: "ae-unknown" },
    { command: "/use-after-effects", file: "../package.json" },
    { command: "/shot-cleanup", file: "references/connector.md" },
    { file: "references/render.md" },
    { path: "/tmp" },
  ])
    assert((await call("ae_get_skill", args)).isError);
}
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
    if (!desktop) await checkGuide(call);
    if (desktop) {
      const state = JSON.parse((await call("desktop_status")).content[0].text);
      assert(state.blender);
      if (state.blender.installed && state.ffmpeg)
        assert(tools.some((tool) => tool.name === "blender_model"));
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
        detail.every((o) => operations.has(o.name) && (writable || o.readOnly)),
      );
    }
    if (writable) assert.deepEqual(available, operations);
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
      "batch.run",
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
