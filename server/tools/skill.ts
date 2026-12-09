import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerSkillTool(server: McpServer) {
  server.registerTool(
    "load_skill",
    {
      description:
        "Read the Soldy Studio skill as Markdown. Omit file for the entry guide or select a workflow reference. File names are relative to the skill root.",
      inputSchema: {
        file: z
          .enum([
            "SKILL.md",
            "references/marketing.md",
            "references/recast.md",
            "references/hooks.md",
            "references/material.md",
            "references/quick.md",
          ])
          .default("SKILL.md"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ file }) => ({
      content: [
        {
          type: "text",
          text: await readFile(
            new URL(`../../skills/soldy/${file}`, import.meta.url),
            "utf8",
          ),
        },
      ],
    }),
  );
}
