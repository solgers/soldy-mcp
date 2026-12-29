import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import manifest from "./package.json" with { type: "json" };

const skills = [
  "use-after-effects",
  "illustration-animation",
  "localization-motion",
  "saas-animation",
  "whiteboard-animation",
  "shot-composer",
  "shot-cleanup",
].map((name) => ({
  command: `/${name}`,
  files:
    name === "use-after-effects"
      ? ["references/connector.md", "references/render.md"]
      : [],
}));

const guides = [
  {
    name: "ae-clean-rig",
    references: [
      "01-construction",
      "02-reference-motion",
      "03-typography",
      "04-gradients-effects",
      "05-media-generation",
      "06-editable-rigs",
      "07-sliders",
      "08-characters",
      "09-validation-delivery",
      "10-ae-scripting",
      "11-character-production",
      "12-symbol-characters",
      "13-localization",
      "14-localization-typography",
      "15-localization-collect",
      "16-localization-recut",
      "17-visual-foundation",
      "18-handoff-adoption",
      ...[
        "overview",
        "animation-transfer",
        "artwork-and-interaction",
        "camera-and-easing",
        "motion-design",
        "native-execution",
      ].map((x) => `boards/${x}`),
      ...[
        "overview",
        "artwork-and-materials",
        "character-performance",
        "native-execution",
      ].map((x) => `characters/${x}`),
      ...[
        "overview",
        "motion-and-depth",
        "native-execution",
        "paper-and-print",
        "prompt-interface",
        "reference-and-review",
        "science-details",
      ].map((x) => `collage/${x}`),
      ...[
        "overview",
        "artwork-preparation",
        "body-construction",
        "face-construction",
        "native-execution-and-delivery",
        "native-puppet",
        "volume-and-instances",
      ].map((x) => `rigging/${x}`),
    ].map((x) => `references/${x}.md`),
  },
  { name: "ae-mcp-realities", references: ["references/bridge-mapping.md"] },
  ...[
    "ae-animation-principles",
    "ae-build-orchestration",
    "ae-ui-mastery",
    "ae-design-first",
    "ae-depth-space",
    "ae-liquid-glass",
    "ae-transition-kit",
    "ae-cleanup",
    "ae-matte-painting",
  ].map((name) => ({ name, references: [] })),
];
const paths = [
  ...skills.flatMap(({ command, files }) =>
    ["SKILL.md", ...files].map((file) => `${command.slice(1)}/${file}`),
  ),
  ...guides.flatMap(({ name, references }) =>
    ["SKILL.md", ...references].map((file) => `${name}/${file}`),
  ),
];

// Scope each path to the selected entry. Never resolve caller input on disk.
function lookup(args) {
  const keys = Object.keys(args);
  if (keys.every((k) => k === "command" || k === "file")) {
    const entry = skills.find((s) => s.command === args.command);
    if (entry && (args.file === undefined || entry.files.includes(args.file)))
      return `${entry.command.slice(1)}/${args.file ?? "SKILL.md"}`;
  }
  if (keys.every((k) => k === "name" || k === "reference")) {
    const entry = guides.find((g) => g.name === args.name);
    if (
      entry &&
      (args.reference === undefined ||
        entry.references.includes(args.reference))
    )
      return `${entry.name}/${args.reference ?? "SKILL.md"}`;
  }
}

export async function readSource() {
  const documents = {};
  for (const path of paths) {
    const folder = path.startsWith("ae-") ? "shared" : "skills";
    const raw = await readFile(
      new URL(`../${folder}/${path}`, import.meta.url),
      "utf8",
    );
    documents[path] = raw.replaceAll("load_skill(", "ae_get_skill(");
  }
  return documents;
}

export async function offlineGuide() {
  const file = new URL("./offline.json", import.meta.url);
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
      if (!lookup(JSON.parse(raw)))
        throw Error(`Broken local reference in ${path}`);
    }
  }
  const tool = {
    name: "ae_get_skill",
    description:
      "Read Soldy offline AE guidance. Omit arguments for the index. Use command and optional file for a user workflow, or name and optional reference for a shared skill. Never mix the two.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string", enum: skills.map((s) => s.command) },
        file: { type: "string", enum: skills.flatMap((s) => s.files) },
        name: { type: "string", enum: guides.map((g) => g.name) },
        reference: {
          type: "string",
          enum: guides.flatMap((g) => g.references),
        },
      },
    },
  };
  function call(args = {}) {
    if (!Object.keys(args).length)
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ version: manifest.version, skills, guides }),
          },
        ],
      };
    const key = lookup(args);
    if (!key)
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "Unknown or mixed skill arguments. Call ae_get_skill with no arguments for the index.",
          },
        ],
      };
    return { content: [{ type: "text", text: documents[key] }] };
  }
  return { tool, call, index: skills, guides };
}
