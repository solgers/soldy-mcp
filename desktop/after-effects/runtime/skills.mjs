import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import manifest from "./package.json" with { type: "json" };

const commands = [
  "use-after-effects",
  "illustration-animation",
  "localization-motion",
  "saas-animation",
  "whiteboard-animation",
  "shot-composer",
  "shot-cleanup",
];
const references = ["references/connector.md", "references/render.md"];
const paths = commands
  .map((command) => `${command}/SKILL.md`)
  .concat(references.map((file) => `use-after-effects/${file}`));

export async function readSource() {
  const documents = {};
  for (const path of paths) {
    const raw = await readFile(
      new URL(`../skills/${path}`, import.meta.url),
      "utf8",
    );
    documents[path] = raw.replaceAll("load_skill(", "ae_get_skill(");
  }
  return documents;
}

export async function offlineGuide() {
  const file = new URL("./offline.json", import.meta.url);
  // Only a source checkout includes the build script. Distributions must
  // never silently fetch skills from a neighboring package or the network.
  const documents =
    !existsSync(file) && existsSync(new URL("./pack.mjs", import.meta.url))
      ? await readSource()
      : JSON.parse(await readFile(file, "utf8"));
  if (Object.keys(documents).length !== paths.length)
    throw Error("Unexpected offline catalog size");
  for (const path of paths) {
    const body = documents[path];
    if (
      typeof body !== "string" ||
      !body.trim() ||
      body.includes("load_skill(")
    )
      throw Error(`Invalid offline document ${path}`);
    if (
      path.endsWith("/SKILL.md") &&
      !body.includes(`name: ${path.split("/")[0]}\n`)
    )
      throw Error(`Unexpected skill identity ${path}`);
    for (const [, raw] of body.matchAll(/ae_get_skill\((\{[^\n]+?\})\)/g)) {
      const { command, file = "SKILL.md" } = JSON.parse(raw);
      if (!paths.includes(`${command.slice(1)}/${file}`))
        throw Error(`Broken local reference in ${path}`);
    }
  }
  const index = commands.map((name) => ({
    command: `/${name}`,
    files: name === "use-after-effects" ? references : [],
  }));
  const tool = {
    name: "ae_get_skill",
    description:
      "Read a bundled Soldy After Effects workflow without opening AE or accessing the network. Omit arguments for the list. Use the same server for shared references.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string", enum: index.map((s) => s.command) },
        file: {
          type: "string",
          enum: references,
          description: "Optional shared guide for /use-after-effects",
        },
      },
    },
  };
  function call(args = {}) {
    const keys = Object.keys(args);
    if (!keys.length)
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ version: manifest.version, skills: index }),
          },
        ],
      };
    const entry = index.find((s) => s.command === args.command);
    if (
      !entry ||
      keys.some((k) => k !== "command" && k !== "file") ||
      (args.file !== undefined && !entry.files.includes(args.file))
    ) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "Unknown bundled skill or reference. Call ae_get_skill with no arguments for the list.",
          },
        ],
      };
    }
    return {
      content: [
        {
          type: "text",
          text: documents[
            `${entry.command.slice(1)}/${args.file ?? "SKILL.md"}`
          ],
        },
      ],
    };
  }
  return { tool, call, index };
}
