#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { connectAE } from "./adapter.mjs";
import manifest from "./package.json" with { type: "json" };
import { offlineGuide } from "./skills.mjs";

const guide = await offlineGuide();
const ae = await connectAE(
  fileURLToPath(new URL(".", import.meta.url)),
  process.execPath,
  process.argv[2] === "--edit",
);
const server = new Server(
  { name: "soldy-after-effects", version: manifest.version },
  {
    capabilities: { tools: {} },
    instructions:
      "For explicit AE workflows, use ae_get_skill with command for the entry and name for its shared guide. Choose relevant references on demand. Verify the live project and permissions before editing.",
  },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [guide.tool, ...ae.tools],
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) =>
  params.name === guide.tool.name
    ? guide.call(params.arguments)
    : ae.call(params.name, params.arguments),
);
server.onclose = () => void ae.close();
await server.connect(new StdioServerTransport());
