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
    // The read-only directory registers separate handlers outside the modes below.
    if (entry.name === "directory.ts") continue;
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
  if (["get_models", "get_quote", "get_tasks", "jobs_wait"].includes(tool.name))
    return "Image, video and audio queries";
  if (tool.name.endsWith("_batch") || tool.name === "show_generation_by_ids")
    return "Batch generation";
  const path = sources.get(tool.name)?.path ?? "";
  if (path.includes("/marketing/")) return "Marketing Studio and Hooks";
  if (path.includes("/recast/")) return "Recast Studio";
  if (path.includes("/audio/")) return "Audio Studio";
  if (path.includes("/assets/")) return "Assets and avatars";
  if (path.endsWith("/quick.ts")) return "Quick Generator";
  return "Workspace and utilities";
}
const purposes: Record<string, string> = {
  load_skill: "Read the Studio entry guide or a workflow reference",
  get_marketing_templates:
    "List published ad templates, required assets and defaults",
  get_marketing_quote:
    "Estimate credits for an explicit Marketing Studio configuration",
  create_marketing_video: "Submit one ad with the approved settings",
  open_marketing_result: "Check an ad task, its cost and its result",
  get_studio_generation_status:
    "Read a Marketing or Recast task status and result without opening a card",
  get_marketing_generations: "Browse ad generation history by page",
  get_hook_presets:
    "List openings and their compatibility with the selected ad template",
  get_recast_templates: "Find published Recast showcases by exact name",
  show_recast_showcases:
    "Browse published Recast examples, three on the first page",
  show_recast_studio: "Open Recast Studio with the selected original and edits",
  upload_recast_video:
    "Import an original from a chat attachment, a local file or an HTTPS video URL",
  get_recast_reference:
    "Check import progress and get the template ID when ready",
  get_recast_quote:
    "Estimate the cost of remaking an original with the selected replacements",
  create_recast_video:
    "Submit one Recast with the approved settings and billing option",
  show_recast_result: "Check a Recast task, its cost and its result by job ID",
  get_studio_materials:
    "Look up workspace images and optional named references without opening a picker",
  show_materials:
    "Choose images from uploads, products, avatars or generations in one picker",
  show_generation_by_ids:
    "Review up to 24 ordered image, video or audio tasks in one gallery",
  parse_product_url:
    "Extract product details and media from a product page without creating a library entry",
  create_product: "Create a reusable product in the library",
  update_product: "Update an existing library product",
  delete_product: "Delete a library product",
  upload_studio_material:
    "Internal card file transfer; not exposed to the model",
  upload_ticket: "Request a short-lived signed PUT URL for a local file",
  upload_complete: "Verify uploaded bytes and save a workspace material",
  upload_material:
    "Upload a user material and return its workspace reference without generation",
  get_avatars:
    "Find presenters by search or ID and return their generation references",
  create_avatar: "Upload a local presenter image and create a user Avatar",
  get_workspaces: "List workspaces available in the authorized organization",
  select_workspace: "Select a workspace within the authorized organization",
  get_models: "List models, settings and limits for one media type",
  get_audio_voices: "Find preset previews or check your own cloned voices",
  upload_audio: "Save a recording for voice change or cloning",
  get_quote:
    "Estimate credits for one configuration or up to six independent requests of one media type",
  create_audio: "Submit approved speech, voice change or voice cloning",
  create_audio_batch:
    "Submit one to six approved speech or voice change requests",
  create_image_batch:
    "Submit one to six approved image requests, one image per request",
  create_video_batch: "Submit one to six approved video requests",
  get_tasks:
    "Browse history, read a task, check up to eight job IDs or inspect Quick retry attempts",
  jobs_wait:
    "Wait for up to eight indexed generation jobs across media types without opening a card",
  create_image: "Submit an image generation that may spend credits",
  create_video: "Submit a video generation that may spend credits",
  show_quick_result: "Preview one image, video, speech or voice change task",
  finalize_quick_draft: "Start a final video from a completed draft",
  retry_quick_task:
    "Retry an eligible terminal task, which may spend additional credits",
  delete_quick_task: "Soft-delete a terminal task record",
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
  "HTTP connections use OAuth. Only local stdio accepts local_path directly; compatible hosts may forward local attachments through file on remote connections. A workspace-bound connection requires reauthorization to switch workspaces.",
  "",
  "Use `get_quote` with `requests` for a batch estimate. Before submission, show the workspace, item estimates and total to the user for approval. Each batch call can spend credits again. Pass the returned `jobs` array directly to `jobs_wait` when nonempty. Single and count requests open a card immediately. For independent batches, once no tasks remain active and at least one is terminal, use `show_generation_by_ids` once with the original indexed jobs across media types (up to 24 per call). Report unresolved IDs separately.",
  "",
  "Cards and agents share estimation, generation and status tools. Use `upload_audio` for Audio Studio recordings and `upload_material` for other attachments, URLs and local stdio files. Studio cards retain their app-only `upload_studio_material` file transport. Each tool lists the connection modes that expose it.",
];
for (const category of [
  "Marketing Studio and Hooks",
  "Recast Studio",
  "Image, video and audio queries",
  "Batch generation",
  "Quick Generator",
  "Audio Studio",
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
  "These replacements apply to full connections. Use `media_type` with `image`, `video` or `audio`. The separate read-only directory keeps `get_quick_models` and `get_quick_tasks` for images and videos.",
  "",
  "Interactive cards use `show_*` in place of `open_*` with the same suffix. Refresh the client tool list after upgrading.",
  "",
  "| Retired tool | Replacement |",
  "| --- | --- |",
  "| `upload_product_images` / `product_upload_images` | Call `upload_material` once per image and retain the returned references in input order |",
  "| `upload_studio_image` / `import_studio_image` | `upload_material` with a host file, HTTPS URL or local stdio path |",
  "| `seedance_generate` | `get_marketing_quote` → `create_marketing_video` |",
  "| `plan_video_ad` | Use `get_marketing_templates` and optional `get_hook_presets` to plan the ad in chat. |",
  "| `estimate_marketing_generation` | `get_marketing_quote` validates the configuration and returns a credit estimate |",
  "| `get_seedance_task`, `get_seedance_share_link` | `open_marketing_result` returns the status, result and share link |",
  "| `submit_recast_generation` | Pass the approved configuration to `create_recast_video` |",
  "| `preview_credit_confirmation` | Show the actual estimate and wait for approval |",
  "| `list_video_ad_templates`, `list_video_ad_hooks`, `list_seedance_history` | Use `get_marketing_templates`, `get_hook_presets`, `get_marketing_generations` |",
  "| `import_recast_showcase` | Use `upload_recast_video` for a supplied original. For a published showcase, use its template ID directly. |",
  "| `image_list_models`, `video_list_models`, `get_quick_models`, `get_audio_catalog` | `get_models` with `media_type` |",
  "| `get_quick_quote`, `get_audio_quote` | `get_quote` with `media_type`. Put Quick settings in `params` or pass the Audio Studio `request`. Use `requests` for a batch estimate. Image and video entries require `{index, params}`. |",
  "| `image_get_task`, `video_get_task` | `show_quick_result` with `media_type` |",
  "| `image_list_tasks`, `video_list_tasks`, `get_quick_tasks`, `get_audio_tasks` | `get_tasks` with `media_type`. Read results from `items`, including single task lookups. Send `job_ids` for a batch. |",
  "| `image_retry_task`, `video_retry_task` | `retry_quick_task` with `media_type` |",
  "| `image_delete_task`, `video_delete_task` | `delete_quick_task` with `media_type` |",
  "| `image_get_lineage`, `video_get_lineage`, `get_quick_task_lineage` | `get_tasks` with `media_type`, `job_id` and `include_attempts=true` |",
  "| `avatar_select` | `get_avatars({avatar_id})` looks up the exact Avatar. Search results also include material references. |",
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
