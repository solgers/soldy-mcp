#!/usr/bin/env node
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { connectAE, maxBatchSize } from "./adapter.mjs";
import pkg from "./package.json" with { type: "json" };
import { renderQueue } from "./queue.mjs";
import { aerender, compose, ffmpeg, sceneTool } from "./scene.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));

const ae = await connectAE(
  root,
  process.execPath,
  process.argv[2] === "--edit",
  { batches: true },
);
const queue = renderQueue(ae);
const [out, project] = process.argv.slice(3);
const enabled = !!(
  process.platform === "darwin" &&
  out &&
  project &&
  [out, project, aerender, ffmpeg].every(
    (p) => isAbsolute(p) && existsSync(p),
  ) &&
  ae.tools.some((t) => t.name === "ae_save_project")
);
const server = new Server(
  { name: "soldy-after-effects", version: pkg.version },
  {
    capabilities: { tools: {} },
    instructions:
      "Inspect ae_catalog and ae_project_info before edits. Stop on incompatible capabilities. Never execute arbitrary code. Use batch.run for independent ordered edits, at most 50 steps. No nested batches or render.start inside a batch. Check child results before recovery. render.start returns pending. Poll render.status every 3 seconds until rendering is false, then verify DONE outputs.",
  },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: enabled ? [...ae.tools, sceneTool] : ae.tools,
}));
function response(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}
let busy = false;
server.setRequestHandler(
  CallToolRequestSchema,
  async ({ params: { name, arguments: args = {} } }) => {
    if (busy)
      return { isError: true, content: [{ type: "text", text: "AE is busy" }] };
    busy = true;
    try {
      const res = await queue.dispatch(name, args, async () => {
        if (name === sceneTool.name && enabled)
          return response(await compose(args, out, project));
        return ae.call(name, args);
      });
      if (name === "ae_catalog" && !res.isError)
        return response({
          ...res.structuredContent,
          ...(res.structuredContent.operations
            ? {
                operations: res.structuredContent.operations.map((op) => {
                  if (op.name === "batch.run")
                    return {
                      ...op,
                      description: `Run 1 to ${maxBatchSize} ordered edits. Each operation must be available here. No nested batches or render.start. Defaults to stopOnError. Earlier successful edits are retained on failure.`,
                    };
                  if (op.name === "render.start" && queue.available)
                    return {
                      ...op,
                      description:
                        "Starts the queued renders once. Poll render.status on this connection until rendering is false and all expected outputs are DONE.",
                    };
                  return op;
                }),
              }
            : {}),
          ...(ae.status.mode === "edit"
            ? {
                asyncRender: queue.available,
                ...(ae.operations.has("batch.run") ? { maxBatchSize } : {}),
              }
            : {}),
          motion: enabled ? "soldy-motion/1" : null,
        });
      return res;
    } catch (e) {
      return {
        isError: true,
        content: [{ type: "text", text: e.message.slice(0, 660) }],
      };
    } finally {
      busy = false;
    }
  },
);
server.onclose = () => void ae.close();
await server.connect(new StdioServerTransport());
