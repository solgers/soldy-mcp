import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import packageInfo from "./package.json" with { type: "json" };

const upstream = "@kumoproductions/mcp-aftereffects";
const pin = packageInfo.dependencies[upstream];
export const contract = "soldy-ae/1";

// These are the public operations supported by the seven motion workflows.
// Never forward generic batches, scripts, menu commands or app settings.
const inspect = new Set([
  "layer.bounds",
  "property.list",
  "text.measure",
  "font.check_glyphs",
  "render.status",
  "render.list_templates",
]);
const edit = new Set([
  "comp.create",
  "comp.duplicate",
  "project.import_file",
  "layer.create_footage",
  "layer.create_null",
  "layer.set_parent",
  "layer.set_anchor",
  "layer.replace_source",
  "transform.set",
  "layer.set_timing",
  "keyframe.set_batch",
  "keyframe.set_easing",
  "layer.create_text",
  "text.set_content",
  "text.set_style",
  "layer.create_shape",
  "shape.add_group",
  "shape.add_rect",
  "shape.add_path",
  "shape.add_stroke",
  "shape.add_fill",
  "shape.add_trim_paths",
  "layer.duplicate",
  "mask.add",
  "mask.set_path",
  "mask.set_props",
  "layer.set_track_matte",
  "effect.add",
  "render.add_to_queue",
  "render.set_output",
  "render.start",
]);
const baseTools = [
  "ae_project_info",
  "ae_comp_info",
  "ae_layer_info",
  "ae_catalog",
  "ae_do",
];
const versioned = new Set(["ae_do", "ae_render_frame", "ae_save_project"]);

function reject(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function describe(tool, operations) {
  if (!versioned.has(tool.name)) return tool;
  const properties = {
    ...tool.inputSchema.properties,
    contract: { type: "string", enum: [contract] },
  };
  if (tool.name === "ae_do")
    properties.operation = { type: "string", enum: [...operations] };
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties,
      required: [...(tool.inputSchema.required ?? []), "contract"],
    },
  };
}

export const maxBatchSize = 50;
export function checkedBatch(args, allowed) {
  const object = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  if (
    !object(args) ||
    Object.keys(args).some((key) => key !== "ops" && key !== "stopOnError") ||
    !Array.isArray(args.ops) ||
    args.ops.length < 1 ||
    args.ops.length > maxBatchSize ||
    (args.stopOnError !== undefined && typeof args.stopOnError !== "boolean")
  )
    throw Error(
      "Expected 1 to " +
        maxBatchSize +
        " operations and optional boolean stopOnError.",
    );
  const ops = args.ops.map((entry, index) => {
    if (
      !object(entry) ||
      Object.keys(entry).some((k) => k !== "operation" && k !== "args") ||
      !allowed.has(entry.operation) ||
      entry.operation === "batch.run" ||
      entry.operation === "render.start" ||
      (entry.args !== undefined && !object(entry.args))
    )
      throw Error(
        "Unavailable operation or invalid child at batch index " +
          index +
          ". No operations sent.",
      );
    return { operation: entry.operation, args: entry.args ?? {} };
  });
  return { ops, stopOnError: args.stopOnError ?? true };
}

export async function connectAE(
  runtime,
  node,
  requestEdit = false,
  { batches = false } = {},
) {
  if (!isAbsolute(runtime) || !isAbsolute(node))
    throw Error("Use absolute AE runtime and Node paths");
  const pkg = join(runtime, "node_modules", upstream);
  // Only the isolated install is eligible. Never resolve a global executable.
  const manifest = JSON.parse(
    await readFile(join(pkg, "package.json"), "utf8"),
  );
  if (manifest.name !== upstream || manifest.version !== pin)
    throw Error(
      `Incompatible AE runtime. Restore ${upstream}@${pin} with the frozen lockfile.`,
    );
  const writable =
    requestEdit && ["0", undefined].includes(process.env.AE_MCP_READONLY);
  const env = {
    AE_MCP_READONLY: writable ? "0" : "1",
    AE_MCP_ENABLE_EVAL: "0",
  };
  for (const key of [
    "AE_MCP_RUNTIME_DIR",
    "AE_MCP_INSTANCE",
    "AE_MCP_EXE",
    "AE_MCP_ALLOW_CATEGORIES",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const client = new Client({
    name: "soldy-ae-adapter",
    version: packageInfo.version,
  });
  const send = (name, args) =>
    client.callTool({ name, arguments: args }, undefined, {
      timeout:
        name === "ae_do" &&
        args.operation === "render.start" &&
        Number.isSafeInteger(args.timeoutMs)
          ? Math.min(31 * 60_000, Math.max(180000, args.timeoutMs + 60000))
          : 180000,
    });
  try {
    await client.connect(
      new StdioClientTransport({
        command: node,
        args: [join(pkg, "dist/index.js")],
        env,
        stderr: "ignore",
      }),
    );
    const identity = client.getServerVersion();
    if (identity?.name !== "mcp-aftereffects" || identity.version !== pin)
      throw Error("Unexpected AE server identity");
    const summary = (await send("ae_catalog", {})).structuredContent;
    if (
      !summary?.ok ||
      !summary.policy.includes("eval.run=disabled") ||
      !summary.policy.includes(writable ? "readonly=off" : "readonly=ON")
    )
      throw Error("Unexpected AE policy");
    const categories = summary.categories.flatMap(
      ({ category, operations: names }) => {
        const operations = names.filter(
          (name) =>
            inspect.has(name) ||
            (writable && (edit.has(name) || (batches && name === "batch.run"))),
        );
        return operations.length
          ? [{ category, operations, operationCount: operations.length }]
          : [];
      },
    );
    const operations = new Set(categories.flatMap((c) => c.operations));
    const allowed = new Set(baseTools);
    if (writable) {
      allowed.add("ae_render_frame");
      allowed.add("ae_save_project");
    }
    const upstreamTools = (await client.listTools()).tools;
    const tools = upstreamTools
      .filter(
        (t) => allowed.has(t.name) && (t.name !== "ae_do" || operations.size),
      )
      .map((t) => describe(t, operations));
    const status = {
      contract,
      upstreamVersion: pin,
      mode: writable ? "edit" : "inspect",
    };
    async function call(name, args = {}) {
      if (!tools.some((t) => t.name === name))
        return reject("Tool unavailable in this Soldy AE session");
      if (name === "ae_catalog") {
        let data = { categories, totalOperations: operations.size };
        if (args.category !== undefined) {
          if (!categories.some((c) => c.category === args.category))
            return reject("Unavailable AE category");
          const result = await send(name, { category: args.category });
          if (result.isError) return result;
          data = {
            category: args.category,
            operations: result.structuredContent.operations.filter((op) =>
              operations.has(op.name),
            ),
          };
        }
        const payload = { ok: true, ...status, ...data };
        return {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        };
      }
      const { contract: requested, ...params } = args;
      if (versioned.has(name) && requested !== contract)
        return reject(
          "Incompatible or missing AE contract. Check ae_catalog before editing.",
        );
      if (name === "ae_do" && !operations.has(params.operation))
        return reject("Operation unavailable in this Soldy AE session");
      if (name === "ae_do" && params.operation === "batch.run") {
        try {
          params.args = checkedBatch(params.args, operations);
        } catch (error) {
          return reject(error.message);
        }
      }
      return send(name, params);
    }
    return { tools, status, operations, call, close: () => client.close() };
  } catch (error) {
    await client.close();
    throw error;
  }
}
