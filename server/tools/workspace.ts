import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";

export function registerWorkspaceTools(
  server: McpServer,
  client: SoldyAPIClient,
  workspaceBound: boolean,
): void {
  server.registerTool(
    "list_workspaces",
    {
      description:
        "List the workspaces available to this connection. A workspace-bound connection returns its approved workspace.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async () => ({
      content: [
        { type: "text", text: JSON.stringify(await client.listWorkspaces()) },
      ],
    }),
  );
  if (workspaceBound) return;
  server.registerTool(
    "select_workspace",
    {
      description:
        "Apply the user's chosen workspace to this MCP connection. Only accepts workspaces accessible in the currently authorized organization. Reconnect and authorize again to change organization.",
      inputSchema: { workspace_id: z.string().min(1) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ workspace_id }) => {
      const workspace = await client.selectWorkspace(workspace_id);
      return {
        content: [{ type: "text", text: JSON.stringify(workspace) }],
        structuredContent: { workspace },
      };
    },
  );
}
