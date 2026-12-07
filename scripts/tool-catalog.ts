import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import ts from "typescript";
import type { ClientAuthOptions } from "../server/api/client.js";
import { createServer } from "../server/server.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "docs/tools.md");
const absoluteLinks = process.argv.includes("--absolute-links");
const sources = new Map<string, { path: string; line: number }>();

function scan(folder: string) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) scan(path);
    else if (path.endsWith(".ts")) {
      const source = ts.createSourceFile(
        path,
        readFileSync(path, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node: ts.Node) {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ["registerTool", "tool"].includes(node.expression.name.text)
        ) {
          const name = node.arguments[0];
          if (name && ts.isStringLiteral(name)) {
            if (sources.has(name.text))
              throw new Error(`Duplicate registration: ${name.text}`);
            sources.set(name.text, {
              path,
              line:
                source.getLineAndCharacterOfPosition(node.getStart(source))
                  .line + 1,
            });
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
}
scan(resolve(root, "server/tools"));

const modes: Array<{ name: string; auth: ClientAuthOptions }> = [
  { name: "API Key / stdio", auth: {} },
  {
    name: "WorkOS HTTP",
    auth: { bearer: true, requireWorkspaceSelection: true },
  },
  {
    name: "Workspace-bound HTTP",
    auth: {
      bearer: true,
      authorizedWorkspace: { id: "wsp_catalog", name: "Catalog" },
    },
  },
];
const catalogs: Array<{ name: string; tools: Tool[] }> = [];
for (const mode of modes) {
  // Discovery only. No tool handler, API request or generation is executed.
  const { server } = createServer(
    "http://api.invalid",
    async () => "catalog-only",
    undefined,
    undefined,
    mode.auth,
  );
  const client = new Client({ name: "tool-catalog", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor ? { cursor } : undefined);
      tools.push(...result.tools);
      cursor = result.nextCursor;
    } while (cursor);
    catalogs.push({ name: mode.name, tools });
  } finally {
    await client.close();
    await server.close();
  }
}
const all = new Map(
  catalogs.flatMap((c) => c.tools.map((tool) => [tool.name, tool])),
);
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}
function visibility(tool: Tool) {
  const ui = record(tool._meta?.ui);
  if (Array.isArray(ui.visibility)) return ui.visibility.join(" + ");
  return tool._meta?.["openai/widgetAccessible"] === true
    ? "model + app"
    : "model (app access unspecified)";
}
function link(name: string) {
  const source = sources.get(name);
  if (!source) throw new Error(`Registration source missing for ${name}`);
  const path = absoluteLinks
    ? `${source.path}:${source.line}`
    : `${relative(dirname(output), source.path)}#L${source.line}`;
  return `[${relative(root, source.path)}:${source.line}](<${path}>)`;
}
function group(tool: Tool) {
  const path = sources.get(tool.name)?.path ?? "";
  if (path.includes("/marketing/")) return "Marketing Studio and Hooks";
  if (path.includes("/recast/")) return "Recast Studio";
  if (path.includes("/assets/")) return "Assets and avatars";
  if (path.endsWith("/quick.ts")) return "Quick Generator";
  return "Workspace and utilities";
}
const purposes: Record<string, string> = {
  load_skill: "Read the Studio entry guide or a workflow reference",
  list_marketing_templates:
    "List published ad templates, required assets and defaults",
  show_marketing_presets:
    "Browse ad templates and open the selected template in the editor",
  open_marketing_studio:
    "Open the ad editor with the selected assets and settings",
  quote_marketing_generation:
    "Validate the ad configuration and estimate its cost in credits",
  generate_marketing_video: "Submit one ad with the approved settings",
  get_marketing_generation: "Check an ad task, its cost and its result",
  get_studio_generation_status:
    "Read a Marketing or Recast task status and result without opening a card",
  list_marketing_generations: "Browse ad generation history by page",
  list_hook_presets:
    "List openings and their compatibility with the selected ad template",
  show_hook_presets:
    "Browse openings and open a compatible ad draft with the selected Hook",
  show_recast_showcases:
    "Browse published Recast examples, three on the first page",
  open_recast_studio: "Open Recast Studio with the selected original and edits",
  import_recast_video:
    "Import an original from a chat attachment, a local file or an HTTPS video URL",
  get_recast_reference:
    "Check import progress and get the template ID when ready",
  quote_recast_generation:
    "Estimate the cost of remaking an original with the selected replacements",
  generate_recast_video:
    "Submit one Recast with the approved settings and billing option",
  get_recast_generation:
    "Check a Recast task, its cost and its result by task ID",
  list_studio_materials:
    "Browse uploaded images or completed image generations by page",
  upload_studio_material:
    "Upload an image from a card and return its material reference",
  product_upload_images:
    "Upload local product images and return accessible image URLs",
  product_parse_url:
    "Extract product details and media from a product page without creating a library entry",
  product_create: "Create a reusable product in the library",
  product_update: "Update an existing library product",
  product_delete: "Delete a library product",
  avatar_search:
    "Find presenters by search or ID and return their generation references",
  avatar_upload: "Upload a local presenter image and create a user Avatar",
  list_workspaces: "List workspaces available in the authorized organization",
  select_workspace: "Select a workspace within the authorized organization",
  image_generate: "Submit an image generation that may spend credits",
  video_generate: "Submit a video generation that may spend credits",
  list_quick_models: "List available models and parameters by media type",
  get_quick_task: "Read a task status and show its result",
  list_quick_tasks: "Browse generation history by media type and page",
  retry_quick_task:
    "Retry an eligible terminal task, which may spend additional credits",
  delete_quick_task: "Soft-delete a terminal task record",
  get_quick_task_lineage: "Read the attempts in a task’s retry history",
};
const lines = [
  "# Soldy MCP tool catalog",
  "",
  "This catalog lists the tools returned by `tools/list` for each connection mode in the local source tree. Tool descriptions appear as registered. Discovery calls no business APIs and creates no paid tasks. Existing connections and deployed versions may expose a different catalog.",
  "",
  "Follow the implementation link to see the registration, inputs and handler. The visibility column shows whether the model, the app card or both can call the tool. Client permissions and server authorization still apply.",
  "",
  "| Connection mode | Registered tools |",
  "| --- | ---: |",
  ...catalogs.map((c) => `| ${c.name} | ${c.tools.length} |`),
  "",
  "HTTP connections use OAuth. Only local stdio connections can upload files by local path. A workspace-bound connection requires reauthorization to switch workspaces.",
  "",
  "Cards and agents share estimation, generation and status tools. Only cards can call `upload_studio_material`. Each tool lists the connection modes that expose it.",
];
for (const category of [
  "Marketing Studio and Hooks",
  "Recast Studio",
  "Quick Generator",
  "Assets and avatars",
  "Workspace and utilities",
]) {
  const tools = [...all.values()].filter((t) => group(t) === category);
  lines.push(
    "",
    `## ${category} (${tools.length})`,
    "",
    "| Tool | Purpose | Visibility | Implementation |",
    "| --- | --- | --- | --- |",
  );
  for (const tool of tools)
    lines.push(
      `| \`${tool.name}\` | ${purposes[tool.name] ?? tool.title ?? "See description below"} | ${visibility(tool)} | ${link(tool.name)} |`,
    );
  for (const tool of tools) {
    const ui = record(tool._meta?.ui);
    const resource = ui.resourceUri ?? tool._meta?.["openai/outputTemplate"];
    const required = tool.inputSchema.required ?? [];
    const parameters = Object.keys(tool.inputSchema.properties ?? {});
    lines.push(
      "",
      `### ${tool.name}`,
      "",
      `**Implementation** ${link(tool.name)}`,
      "",
      `**Connection modes** ${catalogs
        .filter((c) => c.tools.some((t) => t.name === tool.name))
        .map((c) => c.name)
        .join(", ")}`,
      "",
      `**Visibility** ${visibility(tool)}`,
      "",
      "**Registered description**",
      "",
      tool.description ?? "No description registered.",
      "",
      `**Inputs** ${parameters.length ? parameters.map((key) => `\`${key}\`${required.includes(key) ? " (required)" : " (optional)"}`).join(", ") : "None"}`,
    );
    if (resource) lines.push("", `**UI resource** \`${resource}\``);
    if (tool.annotations)
      lines.push("", `**Annotations** \`${JSON.stringify(tool.annotations)}\``);
  }
}
lines.push(
  "",
  "## Retired tools and replacements",
  "",
  "| Retired tool | Replacement |",
  "| --- | --- |",
  "| `seedance_generate` | `quote_marketing_generation` → `generate_marketing_video` |",
  "| `plan_video_ad` | Look up the required templates, Hooks and assets individually. Use `show_marketing_presets` for the picker. |",
  "| `estimate_marketing_generation` | `quote_marketing_generation` validates the configuration and returns a credit estimate |",
  "| `get_seedance_task`, `get_seedance_share_link` | `get_marketing_generation` returns the status, result and share link |",
  "| `submit_recast_generation` | Pass the approved configuration to `generate_recast_video` |",
  "| `preview_credit_confirmation` | Show the actual estimate and wait for approval |",
  "| `list_video_ad_templates`, `list_video_ad_hooks`, `list_seedance_history` | Use `list_marketing_templates`, `list_hook_presets`, `list_marketing_generations` |",
  "| `import_recast_showcase` | Use `import_recast_video` for a supplied original. For a published showcase, use its template ID directly. |",
  "| `image_list_models`, `video_list_models` | `list_quick_models` with `media_type` |",
  "| `image_get_task`, `video_get_task` | `get_quick_task` with `media_type` |",
  "| `image_list_tasks`, `video_list_tasks` | `list_quick_tasks` with `media_type` |",
  "| `image_retry_task`, `video_retry_task` | `retry_quick_task` with `media_type` |",
  "| `image_delete_task`, `video_delete_task` | `delete_quick_task` with `media_type` |",
  "| `image_get_lineage`, `video_get_lineage` | `get_quick_task_lineage` with `media_type` |",
  "| `avatar_select` | `avatar_search({avatar_id})` looks up the exact Avatar. Search results also include material references. |",
  "",
  "Quick generation, task history, retries, deletion, lineage and product and Avatar management remain available. Clients using a retired name must update to its replacement and reconnect.",
  "",
  "## Regenerate the catalog",
  "",
  "```sh",
  "cd services/mcp",
  "bun run scripts/tool-catalog.ts --absolute-links",
  "```",
  "",
  "Omit `--absolute-links` to generate repository-relative links. Use absolute links to open source files locally in Codex.",
  "",
);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, lines.join("\n"));
console.log(
  JSON.stringify({
    output,
    uniqueTools: all.size,
    modes: catalogs.map((c) => ({ name: c.name, count: c.tools.length })),
  }),
);
