import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

export type Usage = (
  event: "mcp.session.connected" | "mcp.tool.requested",
  distinctId: string,
  properties: Record<string, string>,
) => void;

// Only registered, known tool names may leave the server. Never send arbitrary RPC names or arguments.
const groups = {
  marketing: [
    "list_marketing_templates",
    "show_marketing_presets",
    "open_marketing_studio",
    "quote_marketing_generation",
    "generate_marketing_video",
    "get_marketing_generation",
    "list_marketing_generations",
  ],
  recast: [
    "show_recast_showcases",
    "read_recast_showcase_page",
    "import_recast_video",
    "get_recast_reference",
    "open_recast_studio",
    "quote_recast_generation",
    "generate_recast_video",
    "get_recast_generation",
  ],
  hooks: ["list_hook_presets", "show_hook_presets"],
  quick: [
    "list_quick_models",
    "image_generate",
    "video_generate",
    "get_quick_task",
    "get_quick_task_lineage",
    "list_quick_tasks",
    "retry_quick_task",
    "delete_quick_task",
  ],
  shared: [
    "load_skill",
    "list_workspaces",
    "select_workspace",
    "upload_studio_material",
    "list_studio_materials",
    "get_studio_generation_status",
    "avatar_search",
    "avatar_upload",
    "product_upload_images",
    "product_parse_url",
    "product_create",
    "product_update",
    "product_delete",
  ],
};
const studios = new Map(
  Object.entries(groups).flatMap(([studio, names]) =>
    names.map((name): [string, string] => [name, studio]),
  ),
);
export function mcpAgent(name = "") {
  if (/codex/i.test(name)) return "codex";
  if (/claude[ _-]?code/i.test(name)) return "claude_code";
  if (/claude/i.test(name)) return "claude";
  if (/chatgpt/i.test(name)) return "chatgpt";
  if (/cursor/i.test(name)) return "cursor";
  return "other";
}
export function toolUsage(name: unknown, input: unknown) {
  if (typeof name !== "string") return;
  let studio = studios.get(name);
  if (!studio) return;
  const args = typeof input === "object" && input !== null ? input : {};
  if (
    name === "get_studio_generation_status" &&
    "studio" in args &&
    (args.studio === "marketing" || args.studio === "recast")
  )
    studio = args.studio;
  const kind =
    /^(?:get_(?:marketing_generation|recast_generation|recast_reference|studio_generation_status|quick_task)|read_recast_showcase_page)/.test(
      name,
    )
      ? "readback"
      : name.startsWith("quote_")
        ? "estimate"
        : /^(generate_(marketing|recast)_video|image_generate|video_generate|retry_quick_task)$/.test(
              name,
            )
          ? "generate"
          : "interact";
  const props: Record<string, string> = {
    tool_name: name,
    studio,
    action_type: kind,
  };
  const preset =
    name === "open_marketing_studio" && "marketing_template_id" in args
      ? args.marketing_template_id
      : name === "open_recast_studio" && "template_id" in args
        ? args.template_id
        : undefined;
  if (
    typeof preset === "string" &&
    /^(mktpl|rctpl)_[a-zA-Z0-9]{1,48}$/.test(preset)
  )
    props.preset_id = preset;
  return props;
}
export function observeUsage(
  server: McpServer,
  transport: StreamableHTTPServerTransport,
  subject: string,
  capture: Usage,
) {
  const distinctId = `mcp:${createHash("sha256").update(subject).digest("hex")}`;
  const agent = () => mcpAgent(server.server.getClientVersion()?.name);
  let connected = false;
  server.server.oninitialized = () => {
    if (connected) return;
    connected = true;
    capture("mcp.session.connected", distinctId, { agent: agent() });
  };
  const dispatch = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if (
      "method" in message &&
      message.method === "tools/call" &&
      "id" in message
    ) {
      const properties = toolUsage(
        message.params?.name,
        message.params?.arguments,
      );
      if (properties)
        capture("mcp.tool.requested", distinctId, {
          agent: agent(),
          ...properties,
        });
    }
    dispatch?.(message, extra);
  };
}
