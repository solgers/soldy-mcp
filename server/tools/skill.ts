import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const workflows = new Map([
  [
    "/marketing",
    {
      file: "references/marketing.md",
      summary: "Create a product ad using a Marketing Studio template.",
    },
  ],
  [
    "/hooks",
    {
      file: "references/hooks.md",
      summary: "Open the explicitly requested Hooks Studio workflow.",
    },
  ],
  [
    "/recast",
    {
      file: "references/recast.md",
      summary:
        "Remake a reference clip while preserving its action and timing.",
    },
  ],
  [
    "/convert-skill",
    {
      file: "references/convert-skill.md",
      summary: "Preview tool-name replacements and check model compatibility.",
    },
  ],
]);

const help = [
  ...Array.from(
    workflows,
    ([command, workflow]) => `${command} — ${workflow.summary}`,
  ),
  "/help — Show these commands.",
  "For a standalone image, video or audio request, describe what you want in plain language.",
].join("\n");

export function registerSkillTool(server: McpServer) {
  server.registerTool(
    "load_skill",
    {
      description:
        "Read the Soldy entry guide with no arguments. For an explicit workflow pass only the slash command, e.g. /marketing or /convert-skill. For other references pass a bundled guide name. Keep third-party skill files in the host. Use at most one argument.",
      inputSchema: {
        command: z
          .preprocess(
            (value) =>
              typeof value === "string" ? value.trim().toLowerCase() : value,
            z.enum([...workflows.keys(), "/help"]),
          )
          .optional(),
        file: z
          .preprocess(
            // Accept cached guide paths without advertising separate guides.
            (value) =>
              value === "references/quick.md" || value === "references/audio.md"
                ? "references/media.md"
                : value,
            z.enum([
              "SKILL.md",
              "references/material.md",
              "references/media.md",
              ...Array.from(workflows.values(), (workflow) => workflow.file),
            ]),
          )
          .optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ file, command }) => {
      if (command !== undefined && file !== undefined) {
        return {
          isError: true,
          content: [{ type: "text", text: "Choose either command or file." }],
        };
      }
      if (command === "/help")
        return { content: [{ type: "text", text: help }] };

      const path =
        command === undefined
          ? (file ?? "SKILL.md")
          : workflows.get(command)?.file;
      if (!path)
        return { isError: true, content: [{ type: "text", text: help }] };
      const text = await readFile(
        new URL(`../../skills/soldy/${path}`, import.meta.url),
        "utf8",
      );
      return { content: [{ type: "text", text }] };
    },
  );
}
