import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";
import { readMarketingGeneration } from "./marketing/generation.js";
import { readRecastGeneration } from "./recast/generation.js";

export function registerStudioStatus(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
  server.registerTool(
    "get_studio_generation_status",
    {
      description:
        "Read one Marketing or Recast task for an explicit text-only update or when result cards are unavailable. Returns its current state and available outputs without opening a card, waiting or submitting a task.",
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      inputSchema: {
        studio: z.enum(["marketing", "recast"]),
        task_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
      },
    },
    async ({ studio, task_id }) => {
      const read =
        studio === "marketing" ? readMarketingGeneration : readRecastGeneration;
      const { structuredContent } = await read(client, webUrl, task_id);
      return {
        structuredContent,
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
      };
    },
  );
}
