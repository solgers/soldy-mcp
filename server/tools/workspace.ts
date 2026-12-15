import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../api/client.js";

export function registerWorkspaceLookup(
  server: McpServer,
  client: SoldyAPIClient,
  title?: string,
): void {
  server.registerTool(
    "get_workspaces",
    {
      ...(title && { title }),
      description:
        "List the workspaces available to this connection. A workspace-bound connection returns its approved workspace. Set include_balance to true when the user asks for available organization credits or requests the balance during setup.",
      inputSchema: { include_balance: z.boolean().optional() },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ include_balance }) => {
      const workspaces = await client.listWorkspaces();
      if (!include_balance)
        return {
          content: [{ type: "text", text: JSON.stringify(workspaces) }],
        };
      const summary = {
        workspaces,
        available_credits: await client.availableCredits(),
      };
      return {
        structuredContent: summary,
        content: [{ type: "text", text: JSON.stringify(summary) }],
      };
    },
  );
}

export function registerWorkspaceTools(
  server: McpServer,
  client: SoldyAPIClient,
  workspaceBound: boolean,
): void {
  registerWorkspaceLookup(server, client);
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
