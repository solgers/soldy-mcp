import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { OAuthIdentity } from "./auth/soldy.js";
import { jobMediaType } from "./tools/media-common.js";

export type Usage = (
  event: "mcp.session.connected" | "mcp.tool.requested" | "mcp.tool.completed",
  distinctId: string,
  properties: Record<string, string | number>,
) => void;

// Only registered, known tool names may leave the server. Never send arbitrary RPC names or arguments.
const mediaQueries = [
  "get_models",
  "get_quote",
  "get_tasks",
  "jobs_wait",
  "show_generation_by_ids",
];
const groups = {
  marketing: [
    "open_marketing_studio",
    "open_marketing_presets",
    "get_marketing_templates",
    "get_marketing_quote",
    "create_marketing_video",
    "open_marketing_result",
    "get_marketing_generations",
  ],
  recast: [
    "show_recast_showcases",
    "get_recast_showcase_page",
    "get_recast_templates",
    "upload_recast_video",
    "get_recast_reference",
    "show_recast_studio",
    "get_recast_quote",
    "create_recast_video",
    "show_recast_result",
  ],
  hooks: ["get_hook_presets", "open_hook_presets"],
  audio: [
    "get_audio_voices",
    "upload_audio",
    "create_audio",
    "create_audio_batch",
  ],
  quick: [
    // The read-only directory retains these two Quick names.
    "get_quick_models",
    "get_quick_tasks",
    "finalize_quick_draft",
    "create_image",
    "create_image_batch",
    "create_video",
    "create_video_batch",
    "show_quick_result",
    "retry_quick_task",
    "delete_quick_task",
  ],
  shared: [
    ...mediaQueries,
    "load_skill",
    "get_workspaces",
    "select_workspace",
    "get_studio_materials",
    "show_materials",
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
  // Match the actual transport names. Diagnostic probes can use generic names.
  if (/^openclaw-bundle-mcp$/i.test(name)) return "openclaw";
  if (/^dsh-mcp-client$/i.test(name)) return "deepseek";
  if (/^gemini-cli-mcp-client$/i.test(name)) return "gemini_cli";
  if (/^grok-shell-.+|^grok-cli\//i.test(name)) return "grok";
  if (/^kimi-code$/i.test(name)) return "kimi_code";
  if (/^paperclip$/i.test(name)) return "paperclip";
  if (/codex/i.test(name)) return "codex";
  if (/claude[ _-]?code/i.test(name)) return "claude_code";
  if (/claude/i.test(name)) return "claude";
  if (/chatgpt/i.test(name)) return "chatgpt";
  if (/cursor/i.test(name)) return "cursor";
  if (/hermes/i.test(name)) return "hermes";
  if (/deepseek/i.test(name)) return "deepseek";
  if (/openai/i.test(name)) return "openai";
  return "other";
}

// OAuth carries a canonical family from the API, not a raw client name.
function grantAgent(value?: string) {
  switch (value) {
    case "openclaw":
    case "hermes":
    case "claude_code":
    case "codex":
    case "cursor":
    case "gemini_cli":
    case "kimi_code":
    case "grok":
    case "paperclip":
      return value;
    default:
      return "other";
  }
}

export function toolUsage(name: unknown, input: unknown) {
  if (typeof name !== "string") return;
  let studio = studios.get(name);
  if (!studio) return;
  const args = typeof input === "object" && input !== null ? input : {};
  if (
    (name === "jobs_wait" || name === "show_generation_by_ids") &&
    "jobs" in args &&
    Array.isArray(args.jobs)
  ) {
    const types = args.jobs.map((job) => jobMediaType(job?.job_id));
    if (types.length && types.every((type) => type === "audio"))
      studio = "audio";
    if (
      types.length &&
      types.every((type) => type === "image" || type === "video")
    )
      studio = "quick";
  } else if (
    (mediaQueries.includes(name) || name === "show_quick_result") &&
    "media_type" in args
  ) {
    if (args.media_type === "audio") studio = "audio";
    if (args.media_type === "image" || args.media_type === "video")
      studio = "quick";
  }
  if (
    name === "get_studio_generation_status" &&
    "studio" in args &&
    (args.studio === "marketing" || args.studio === "recast")
  )
    studio = args.studio;
  const kind =
    /^(?:jobs_wait|get_(?:recast_reference|studio_generation_status|quick_tasks|tasks)|get_recast_showcase_page|(?:open_marketing_result|show_(?:(?:recast|quick)_result|generation_by_ids)))/.test(
      name,
    )
      ? "readback"
      : name.endsWith("_quote")
        ? "estimate"
        : /^(create_(marketing|recast)_video|create_(image|video|audio)(_batch)?|retry_quick_task|finalize_quick_draft)$/.test(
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
    name === "get_marketing_quote" &&
    "configuration" in args &&
    args.configuration !== null &&
    typeof args.configuration === "object" &&
    "marketing_template_id" in args.configuration
      ? args.configuration.marketing_template_id
      : name === "show_recast_studio" && "template_id" in args
        ? args.template_id
        : undefined;
  if (
    typeof preset === "string" &&
    /^(mktpl|rctpl)_[a-zA-Z0-9]{1,48}$/.test(preset)
  )
    props.preset_id = preset;
  if (name === "upload_ticket") props.upload_stage = "ticket";
  if (
    [
      "upload_material",
      "upload_audio",
      "upload_complete",
      "upload_studio_material",
    ].includes(name)
  )
    props.upload_stage = "save";
  if (name === "upload_ticket" || name === "upload_complete")
    props.upload_method = "direct";
  if (name === "upload_studio_material") props.upload_method = "card";
  if (name === "upload_material" || name === "upload_audio")
    props.upload_method =
      "file" in args ? "file" : "source_url" in args ? "url" : "unknown";
  return props;
}

type Attribution = {
  agent: ReturnType<typeof mcpAgent>;
  connected: boolean;
  touched: number;
};

// Stateless HTTP creates a transport per POST. Retain only an allowlisted
// family per hashed authorization, never the bearer, client name or tokens.
export function grantAttribution(now = Date.now) {
  const grants = new Map<string, Attribution>();
  return (identity: string, userAgent?: string) => {
    const key = createHash("sha256").update(identity).digest("hex");
    const touched = now();
    const prior = grants.get(key);
    const entry: Attribution = prior ?? {
      agent: "other",
      connected: false,
      touched,
    };
    if (touched - entry.touched >= 30 * 60_000) entry.connected = false;
    if (entry.agent === "other") entry.agent = mcpAgent(userAgent);
    entry.touched = touched;
    grants.delete(key);
    grants.set(key, entry);
    if (grants.size > 4096) grants.delete(grants.keys().next().value ?? "");
    return entry;
  };
}

export function observeUsage(
  server: McpServer,
  transport: StreamableHTTPServerTransport,
  identity: Pick<OAuthIdentity, "sub" | "analytics_user_id" | "oauth_agent">,
  capture: Usage,
  source: Attribution = { agent: "other", connected: false, touched: 0 },
) {
  // Existing grants predate website identity binding. Keep their anonymous
  // series intact and never send a WorkOS subject or raw client metadata.
  const userId = identity.analytics_user_id;
  const distinctId =
    userId ?? `mcp:${createHash("sha256").update(identity.sub).digest("hex")}`;
  const oauthAgent = grantAgent(identity.oauth_agent);
  const attribution = () => ({
    agent: source.agent === "other" ? oauthAgent : source.agent,
    oauth_agent: oauthAgent,
    ...(userId ? { user_id: userId } : {}),
  });
  server.server.oninitialized = () => {
    if (source.connected) return;
    source.connected = true;
    capture("mcp.session.connected", distinctId, attribution());
  };
  // Scope request IDs to the transport. Clients can reuse the same ID on
  // separate POSTs and complete multiple calls out of order.
  const pending = new Map<
    string | number,
    { started: number; props: Record<string, string> }
  >();
  const dispatch = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if (
      "method" in message &&
      message.method === "initialize" &&
      isInitializeRequest(message)
    ) {
      const agent = mcpAgent(message.params.clientInfo.name);
      if (agent !== "other" && agent !== source.agent) {
        source.agent = agent;
        source.connected = false;
      }
    }
    if (
      "method" in message &&
      message.method === "tools/call" &&
      "id" in message
    ) {
      const properties = toolUsage(
        message.params?.name,
        message.params?.arguments,
      );
      if (properties) {
        const props = { ...attribution(), ...properties };
        pending.set(message.id, { started: performance.now(), props });
        capture("mcp.tool.requested", distinctId, props);
      }
    }
    dispatch?.(message, extra);
  };
  const send = transport.send.bind(transport);
  transport.send = (message, options) => {
    if (("error" in message || "result" in message) && message.id != null) {
      const call = pending.get(message.id);
      if (call) {
        pending.delete(message.id);
        const error =
          "error" in message
            ? "rpc_error"
            : message.result.isError === true
              ? "tool_error"
              : undefined;
        capture("mcp.tool.completed", distinctId, {
          ...call.props,
          duration_ms: Math.round(performance.now() - call.started),
          outcome: error ? "failure" : "success",
          ...(error ? { error_type: error } : {}),
        });
      }
    }
    return send(message, options);
  };
}
