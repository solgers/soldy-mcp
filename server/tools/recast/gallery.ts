import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { createViewReader, mediaOrigins } from "../../ui/resources.js";
import { listPublishedShowcases, listShowcaseCategories } from "./catalog.js";
import { readRecastTrial } from "./free-trial.js";
import { renderShowcaseGallery } from "./view.js";

export const RECAST_GALLERY_URI = "ui://soldy/recast-showcases.html";
export const RECAST_SHOWCASE_DESCRIPTION =
  "Each call returns an interactive Recast showcase card for display in the conversation. Call once when the user asks to browse Soldy Recast showcases or wants to start a Soldy Recast without a reference video. The card shows up to three published showcases on the first page, with muted sample previews. Scroll inside the card for further pages or switch between the website's categories, Explore and Trending. Use it only to open the picker, and answer capability questions directly. For named-template lookup, call get_recast_templates. When the user supplies a reference video, use the Recast import workflow. Selecting a showcase opens its creation panel without starting generation or spending credits. View more opens the full catalog in Recast Studio.";

function registerShowcaseResource(server: McpServer, studioUrl: string): void {
  const mimeType = "text/html;profile=mcp-app";
  const readHtml = createViewReader(() => renderShowcaseGallery(studioUrl));
  server.registerResource(
    "recast-showcases",
    RECAST_GALLERY_URI,
    {
      mimeType,
      description:
        "Published Recast Studio showcases with video previews and an inline draft editor.",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType,
          text: readHtml(),
          _meta: {
            "openai/widgetCSP": {
              resource_domains: mediaOrigins,
              connect_domains: mediaOrigins,
              redirect_domains: [new URL(studioUrl).origin, ...mediaOrigins],
            },
            ui: {
              domain: new URL(studioUrl).origin,
              prefersBorder: true,
              csp: {
                resourceDomains: mediaOrigins,
                connectDomains: mediaOrigins,
              },
            },
          },
        },
      ],
    }),
  );
}

export function registerRecastLookup(
  server: McpServer,
  apiUrl: string,
  surface: "studio" | "directory",
): void {
  server.registerTool(
    "get_recast_templates",
    {
      title: "Find a Recast template by name",
      description:
        surface === "directory"
          ? "Find published Recast templates by exact name and return their IDs and preview links."
          : "Look up an exact published showcase name across categories. For one match, use its template_id in open_recast_studio. For multiple matches, show previews and ask which one to use. For zero matches, ask for the correct name.",
      inputSchema: {
        name: z.string().trim().min(1).max(255),
        page: z.number().int().positive().default(1),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ name, page }) => {
      const catalog = await listPublishedShowcases(
        apiUrl,
        page,
        undefined,
        undefined,
        name,
      );
      const result = {
        matches: catalog.showcases.map(({ name, template_id, video }) => ({
          name,
          template_id,
          preview: video,
        })),
        page: catalog.page,
      };
      return {
        structuredContent: result,
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    },
  );
}

export function registerRecastGallery(
  server: McpServer,
  apiUrl: string,
  webUrl: string,
  client: SoldyAPIClient,
): void {
  const studioUrl = new URL("/app/recast-studio", webUrl).href;
  registerShowcaseResource(server, studioUrl);
  registerRecastLookup(server, apiUrl, "studio");
  server.registerTool(
    "get_recast_showcase_page",
    {
      title: "Recast catalog page",
      description:
        "Read a page of published Recast templates for the open picker.",
      inputSchema: {
        page: z.number().int().positive(),
        catalog_type: z.enum(["explore", "trending"]),
        source_category: z.string().trim().min(1).max(200).optional(),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
    },
    async ({ page, catalog_type, source_category }) => ({
      structuredContent: await listPublishedShowcases(
        apiUrl,
        page,
        catalog_type,
        source_category,
      ),
      content: [],
    }),
  );
  server.registerTool(
    "open_recast_showcases",
    {
      title: "Soldy Recast Showcases",
      description: RECAST_SHOWCASE_DESCRIPTION,
      inputSchema: {
        page: z.literal(1).default(1),
        catalog_type: z.enum(["explore", "trending"]).default("explore"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: RECAST_GALLERY_URI },
        "openai/outputTemplate": RECAST_GALLERY_URI,
        "openai/toolInvocation/invoking": "Opening Recast showcases",
        "openai/toolInvocation/invoked": "Opened Recast showcases",
      },
    },
    async ({ page, catalog_type }) => {
      const [catalog, free_trial, categories] = await Promise.all([
        listPublishedShowcases(apiUrl, page, catalog_type),
        readRecastTrial(client),
        listShowcaseCategories(apiUrl).catch(() => []),
      ]);
      return {
        content: [
          {
            type: "text",
            text: [
              catalog.showcases.length
                ? `Recast Studio: ${catalog.page.total_count} published templates. Page ${catalog.page.page_index}.`
                : "No published Recast showcases on this page.",
              ...(free_trial?.available
                ? [
                    `Free Recast generations available: ${free_trial.remaining}.`,
                  ]
                : []),
              ...catalog.showcases.map((item) =>
                [
                  item.name,
                  item.description,
                  `Preview: ${item.video}`,
                  `Reference: ${item.reference}`,
                  item.prompt,
                ]
                  .filter(Boolean)
                  .join("\n"),
              ),
              `View more in Recast Studio: ${studioUrl}`,
            ].join("\n\n"),
          },
        ],
        structuredContent: {
          ...catalog,
          categories,
          free_trial,
          catalog_type,
          studioUrl,
          can_upload: client.acceptsMaterialUpload,
          can_browse_materials: true,
          can_generate: true,
        },
      };
    },
  );
}
