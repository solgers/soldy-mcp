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
    "get_marketing_templates",
    "open_marketing_presets",
    "open_marketing_studio",
    "get_marketing_quote",
    "create_marketing_video",
    "open_marketing_result",
    "get_marketing_generations",
  ],
  recast: [
    "open_recast_showcases",
    "get_recast_showcase_page",
    "get_recast_templates",
    "upload_recast_video",
    "get_recast_reference",
    "open_recast_studio",
    "get_recast_quote",
    "create_recast_video",
    "open_recast_result",
  ],
  hooks: ["get_hook_presets", "open_hook_presets"],
  quick: [
    "get_quick_models",
    "create_image",
    "create_video",
    "open_quick_result",
    "get_quick_tasks",
    "retry_quick_task",
    "delete_quick_task",
  ],
  shared: [
    "load_skill",
    "get_workspaces",
    "select_workspace",
    "get_studio_materials",
    "get_studio_generation_status",
    "get_avatars",
    "upload_material",
    "upload_ticket",
    "upload_complete",
    "upload_studio_material",
    "create_avatar",
    "parse_product_url",
    "create_product",
    "update_product",
    "delete_product",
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
    /^(?:get_(?:recast_reference|studio_generation_status|quick_tasks)|get_recast_showcase_page|open_(?:marketing|recast|quick)_result)/.test(
      name,
    )
      ? "readback"
      : /^get_(marketing|recast)_quote$/.test(name)
        ? "estimate"
        : /^(create_(marketing|recast)_video|create_image|create_video|retry_quick_task)$/.test(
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
