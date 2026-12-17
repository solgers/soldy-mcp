import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SoldyAPIClient } from "../../api/client.js";
import { createViewReader, readView, renderView } from "../../ui/resources.js";
import { registerResultResource } from "../../ui/results.js";
import { materialFilters, readMaterials } from "./materials.js";

export function registerShowMaterials(
  server: McpServer,
  client: SoldyAPIClient,
  webUrl: string,
) {
  const uri = "ui://soldy/materials.html";
  const readHtml = createViewReader(() =>
    renderView(readView("materials/gallery.html.tmpl"), {
      styles: readView("materials/gallery.css"),
      bridge: readView("shared/card.js"),
      script: [
        readView("shared/reference.js"),
        readView("materials/gallery.js"),
      ].join("\n"),
    }),
  );
  registerResultResource(server, webUrl, "materials", readHtml);
  server.registerTool(
    "show_materials",
    {
      title: "Choose materials",
      description:
        "Show one workspace image picker for uploads, saved products, avatars or generated images. Use search for a name or @name. Generation search covers only the fetched page. For a data lookup, use get_studio_materials with include_references=true. Candidates are not selections. Wait for the user to choose, especially on duplicate names. Does not upload, generate, change the library or spend credits.",
      inputSchema: materialFilters,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: { ui: { resourceUri: uri }, "openai/outputTemplate": uri },
    },
    async (args) => {
      const value = await readMaterials(
        client,
        { ...args, category: "all", avatar_tab: "all" },
        "studio",
        true,
      );
      const card = { ...value, mode: "materials" };
      return {
        structuredContent: card,
        content: [{ type: "text", text: JSON.stringify(card) }],
      };
    },
  );
}
