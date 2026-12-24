import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ClientAuthOptions, SoldyAPIClient } from "./api/client.js";
import { DIRECTORY_INSTRUCTIONS, SERVER_INSTRUCTIONS } from "./instructions.js";
import { registerAvatarTools } from "./tools/assets/avatar.js";
import { registerStudioMaterials } from "./tools/assets/materials.js";
import { registerProductTools } from "./tools/assets/product.js";
import { registerShowMaterials } from "./tools/assets/show-materials.js";
import { registerMaterialUpload } from "./tools/assets/upload.js";
import { registerAudioGeneration } from "./tools/audio/generation.js";
import { registerAudioVoices } from "./tools/audio/queries.js";
import { registerAudioUpload } from "./tools/audio/upload.js";
import { registerBatchResults } from "./tools/batch-results.js";
import { registerDirectoryTools } from "./tools/directory.js";
import { registerJobsWait } from "./tools/jobs-wait.js";
import { registerMarketingTools } from "./tools/marketing/register.js";
import { registerMediaBatches } from "./tools/media-batch.js";
import { registerMediaQueries } from "./tools/media-queries.js";
import { registerMediaQuote } from "./tools/media-quote.js";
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
      name: authOptions.readOnly ? "Soldy (read-only)" : "Soldy AI",
      version: createRequire(import.meta.url)("../package.json").version,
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
      instructions: authOptions.readOnly
        ? DIRECTORY_INSTRUCTIONS
        : SERVER_INSTRUCTIONS,
    },
  );

  const client = new SoldyAPIClient(
    apiUrl,
    getApiKey,
    onUnauthorized,
    authOptions,
  );

  // The directory exposes only explicitly registered query tools. Do not load
  // creation skills, widget resources or mutable tools into this server.
  if (authOptions.readOnly) {
    if (!authOptions.authorizedWorkspace || !authOptions.bearer) {
      throw new Error("Directory access requires workspace authorization");
    }
    registerDirectoryTools(server, client, webUrl, apiUrl);
    return { server };
  }

  registerSkillTool(server, apiUrl);
  registerStudioStatus(server, client, webUrl);
  registerStudioMaterials(server, client);
  registerShowMaterials(server, client, webUrl);
  registerMaterialUpload(server, client);
  registerMediaQueries(server, client);
  registerJobsWait(server, client);
  registerBatchResults(server, client, webUrl);
  registerMediaQuote(server, client);
  const submitCopies = registerMediaBatches(
    server,
    client,
    requireQuickImageRequestId,
  );
  registerAudioVoices(server, client, webUrl);
  registerAudioUpload(server, client);
  registerAudioGeneration(server, client, submitCopies);
  registerGenerationTools(
    server,
    client,
    Boolean(authOptions.authorizedWorkspace),
    webUrl,
    submitCopies,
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
