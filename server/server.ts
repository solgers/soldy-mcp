import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ClientAuthOptions, SoldyAPIClient } from "./api/client.js";
import { SERVER_INSTRUCTIONS } from "./instructions.js";
import { registerAvatarTools } from "./tools/assets/avatar.js";
import { registerStudioMaterials } from "./tools/assets/materials.js";
import { registerProductTools } from "./tools/assets/product.js";
import { registerMaterialUpload } from "./tools/assets/upload.js";
import { registerMarketingTools } from "./tools/marketing/register.js";
import { registerGenerationTools } from "./tools/quick.js";
import { registerRecastGallery } from "./tools/recast/gallery.js";
import { registerRecastGeneration } from "./tools/recast/generation.js";
import { registerSkillTool } from "./tools/skill.js";
import { registerStudioStatus } from "./tools/studio-status.js";
import { registerWorkspaceTools } from "./tools/workspace.js";
import { DEFAULT_WEB_URL } from "./ui/links.js";

export function createServer(
  apiUrl: string,
  getApiKey: () => Promise<string>,
  webUrl = DEFAULT_WEB_URL,
  onUnauthorized?: () => Promise<void>,
  authOptions: ClientAuthOptions = {},
  requireQuickImageRequestId = false,
): { server: McpServer } {
  const server = new McpServer(
    {
      name: "Soldy AI",
      version: "0.8.0",
      icons: [
        {
          src: `${DEFAULT_WEB_URL}/images/soldy-logo-min.png`,
          mimeType: "image/png",
          sizes: ["560x560"],
        },
      ],
    },
    {
      capabilities: { tools: {} },
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  const client = new SoldyAPIClient(
    apiUrl,
    getApiKey,
    onUnauthorized,
    authOptions,
  );

  // Tools
  registerSkillTool(server);
  registerStudioStatus(server, client, webUrl);
  registerStudioMaterials(server, client);
  registerMaterialUpload(server, client);
  registerGenerationTools(
    server,
    client,
    Boolean(authOptions.authorizedWorkspace),
    webUrl,
    requireQuickImageRequestId,
  );
  registerMarketingTools(server, client, webUrl);
  registerProductTools(server, client);
  registerAvatarTools(server, client);
  registerRecastGallery(server, apiUrl, webUrl, client);
  registerWorkspaceTools(
    server,
    client,
    Boolean(authOptions.authorizedWorkspace),
  );
  registerRecastGeneration(server, client, webUrl);

  return { server };
}
