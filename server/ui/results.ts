import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import {
  createViewReader,
  mediaOrigins,
  readView,
  renderDownloadScript,
  renderView,
} from "./resources.js";

const uri = "ui://soldy/generation-result.html";
const mimeType = "text/html;profile=mcp-app";
export const resultTemplate = {
  ui: { resourceUri: uri },
  "openai/outputTemplate": uri,
};

function mediaUrl(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (mediaOrigins.includes(url.origin) && !url.username && !url.password)
    return url.href;
}

export function generationResult(
  kind: "image" | "video",
  task: { status?: string; error?: string; results?: Record<string, unknown> },
  summary: string,
): CallToolResult {
  const data = task.results ?? {};
  let candidates: unknown[] = [];
  if (task.status === "succeeded") {
    if (kind === "video") {
      candidates = Array.isArray(data.video_url)
        ? data.video_url
        : [data.video_url];
    } else if (Array.isArray(data.outputs) && data.outputs.length) {
      candidates = data.outputs
        .filter((o) => o?.status === "succeeded")
        .map((o) => o.url);
    } else {
      candidates =
        Array.isArray(data.image_urls) && data.image_urls.length
          ? data.image_urls
          : [data.image_url];
    }
  }
  const urls = [
    ...new Set(candidates.map(mediaUrl).filter((u): u is string => Boolean(u))),
  ];
  return {
    content: [
      { type: "text", text: summary },
      ...urls.map((url, index): CallToolResult["content"][number] => ({
        type: "resource_link",
        uri: url,
        name: `${kind} ${index + 1}`,
      })),
    ],
    structuredContent: {
      kind,
      status: task.status ?? "unknown",
      urls,
      ...(task.error ? { error: task.error } : {}),
      ...(kind === "video" && mediaUrl(data.thumbnail_url)
        ? { poster: mediaUrl(data.thumbnail_url) }
        : {}),
    },
  };
}

export function registerGenerationResult(server: McpServer, webUrl: string) {
  const readHtml = createViewReader(() =>
    renderView(readView("results/generation.html.tmpl"), {
      mediaOrigins: JSON.stringify(mediaOrigins),
    })
      .replace("</style>", () => `${readView("shared/download.css")}\n</style>`)
      .replace("<script>", () => `<script>\n${renderDownloadScript()}\n`),
  );
  server.registerResource("generation-result", uri, { mimeType }, async () => ({
    contents: [
      {
        uri,
        mimeType,
        text: readHtml(),
        _meta: {
          ui: {
            domain: new URL(webUrl).origin,
            csp: {
              resourceDomains: mediaOrigins,
              connectDomains: mediaOrigins,
            },
          },
          "openai/widgetCSP": {
            resource_domains: mediaOrigins,
            connect_domains: mediaOrigins,
            redirect_domains: mediaOrigins,
          },
        },
      },
    ],
  }));
}
