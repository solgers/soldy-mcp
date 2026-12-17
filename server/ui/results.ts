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

export function mediaUrl(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (
    url.protocol === "https:" &&
    mediaOrigins.includes(url.origin) &&
    !url.username &&
    !url.password
  )
    return url.href;
}

// Only expose public assets here. Original downloads use entitlement-aware URLs.
export function publicMediaUrl(value: unknown): string | undefined {
  const href = mediaUrl(value);
  if (!href) return;
  const url = new URL(href);
  if (url.search || url.hash) return;
  try {
    const path = decodeURIComponent(url.pathname);
    if (
      /(?:^|\/)(?:generation-originals|audio-recordings|private)(?:\/|$)|audio(?:upload|rec)_|%[0-9a-f]{2}/i.test(
        path,
      )
    )
      return;
  } catch {
    return;
  }
  return href;
}

export function referenceImages(values: unknown[]): string[] {
  return [
    ...new Set(
      values.map(publicMediaUrl).filter((url): url is string => Boolean(url)),
    ),
  ];
}

export function resultDetails(webUrl: string) {
  return {
    pollingScript: readView("results/polling.js"),
    galleryScript: readView("results/gallery.js"),
    galleryStyles: readView("results/gallery.css"),
    detailStyles: readView("results/details.css"),
    detailScript: [
      readView("shared/reference.js"),
      readView("results/details.js"),
    ].join("\n"),
    webOrigin: JSON.stringify(new URL(webUrl).origin),
  };
}

export function quickResultUrls(
  kind: "image" | "video",
  task: { status?: string; results?: Record<string, unknown> },
) {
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
  return [
    ...new Set(candidates.map(mediaUrl).filter((u): u is string => Boolean(u))),
  ];
}

export function generationResult(
  kind: "image" | "video",
  task: { status?: string; error?: string; results?: Record<string, unknown> },
  summary: string,
): CallToolResult {
  const data = task.results ?? {};
  const urls = quickResultUrls(kind, task);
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
      ...resultDetails(webUrl),
      mediaOrigins: JSON.stringify(mediaOrigins),
    })
      .replace("</style>", () => `${readView("shared/download.css")}\n</style>`)
      .replace("<script>", () => `<script>\n${renderDownloadScript()}\n`),
  );
  registerResultResource(server, webUrl, "generation-result", readHtml);
}

export function registerResultResource(
  server: McpServer,
  webUrl: string,
  name: string,
  readHtml: () => string,
) {
  const resourceUri = `ui://soldy/${name}.html`;
  server.registerResource(name, resourceUri, { mimeType }, async () => ({
    contents: [
      {
        uri: resourceUri,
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
            redirect_domains: [new URL(webUrl).origin, ...mediaOrigins],
          },
        },
      },
    ],
  }));
}
