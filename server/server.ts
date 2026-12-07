import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ClientAuthOptions, SoldyAPIClient } from "./api/client.js";
import { SERVER_INSTRUCTIONS } from "./instructions.js";
import { registerAvatarTools } from "./tools/assets/avatar.js";
import { registerStudioMaterials } from "./tools/assets/materials.js";
import { registerProductTools } from "./tools/assets/product.js";
import { registerMarketingTools } from "./tools/marketing/register.js";
import { registerGenerationTools } from "./tools/quick.js";
import {
  RECAST_SHOWCASE_DESCRIPTION,
  registerRecastGallery,
} from "./tools/recast/gallery.js";
import { registerRecastGeneration } from "./tools/recast/generation.js";
import { createRecastUploads } from "./tools/recast/video-picker.js";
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
  uploads = createRecastUploads(),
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
      instructions: [
        "For Soldy Studio workflows, use load_skill to read the entry guide and the relevant Marketing, Recast or Hooks reference when not already available in this conversation. Use only tools exposed by this connection.",
        "Route by the user's goal and the current conversation. Use Soldy Recast to remake a reference clip, preserve its shots or timing, or replace a person, product or scene in it. A request for a Genjutsu-style remake is one example. Answer capability questions directly without opening templates. Respect an explicitly requested provider or model. For a remake, reuse the selected reference or import the supplied attachment, accessible local file or HTTPS video with import_recast_video. If the attachment cannot be read, call show_recast_video_upload once. Open the showcase picker only for browsing or when starting without a reference.",
        "Across Soldy Studios, reuse the user's selected inputs and settings. Use the capability default model when omitted. Validate a named model against that capability and explain unsupported choices. Collect only missing requirements. Summarize the capability, inputs, settings and estimated credits, follow its fee confirmation rule, and submit once. For a chat submission, reply from the actual receipt and end the turn. Do not open a result card or poll automatically. For a later text progress request, read get_studio_generation_status once per requested task. Only keep waiting when explicitly asked to wait. Use the existing Studio result card for a requested preview or download, or when a creation card requests it. Describe any remaining work from the user request and actual task states.",
        "While intent is unclear, use the current conversation and its attachments. To browse, reopen or change Marketing ad presets, call show_marketing_presets with existing materials and settings. Once Marketing intent and the published preset are clear, call open_marketing_studio with existing product and presenter references to display or reopen the editable materials card. Never substitute a self-written HTML page for a registered Studio UI unless explicitly asked to build a page. Browsing and editing never starts a generation.",
        RECAST_SHOWCASE_DESCRIPTION,
        "For browsing or reopening Hooks Studio presets, call show_hook_presets when available. Each Hook card opens its compatible Marketing Studio creation panel with the selected Hook and existing materials. Hook selection is not generation; system Hook display copy must not be concatenated into the user's prompt.",
        authOptions.authorizedWorkspace
          ? "This connection is bound to the workspace approved in Soldy. For a selected Studio showcase, pass its template_id to quote_recast_generation directly. Submit the quoted configuration only after user approval. Generation spends organization credits."
          : SERVER_INSTRUCTIONS,
      ].join("\n\n"),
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
  registerGenerationTools(
    server,
    client,
    Boolean(authOptions.authorizedWorkspace),
    webUrl,
  );
  registerMarketingTools(server, client, webUrl);
  if (!authOptions.authorizedWorkspace) registerProductTools(server, client);
  if (!authOptions.authorizedWorkspace) registerAvatarTools(server, client);
  registerRecastGallery(server, apiUrl, webUrl, client);
  registerWorkspaceTools(
    server,
    client,
    Boolean(authOptions.authorizedWorkspace),
  );
  registerRecastGeneration(server, client, webUrl, uploads);

  return { server };
}
