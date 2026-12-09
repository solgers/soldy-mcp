import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../../api/client.js";
import { formatApiError } from "../../api/errors.js";
import { resolveLocalFilePath } from "../../api/files.js";

type TextContent = { type: "text"; text: string };
type ToolResult = { content: TextContent[]; isError?: boolean };

interface Avatar {
  id: string;
  name: string;
  description: string;
  source: "user" | "system";
  slug?: string;
  original_filename?: string;
  workspace_id?: string;
  project_id?: string;
  media_type: string;
  gcs_url?: string[] | null;
  thumbnail_url?: string;
  volcan_sync_status?: string;
}

function jsonResult(value: unknown): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}

function errorResult(message: string, details?: unknown): ToolResult {
  const suffix =
    details === undefined ? "" : `\n${JSON.stringify(details, null, 2)}`;
  return {
    content: [{ type: "text", text: `${message}${suffix}` }],
    isError: true,
  };
}

function apiError(resp: ApiResponse, details?: unknown): ToolResult {
  return errorResult(formatApiError(resp), details);
}

function primaryUrl(avatar: Avatar): string | undefined {
  return avatar.gcs_url?.find(
    (url) => typeof url === "string" && url.trim().length > 0,
  );
}

function selection(
  avatar: Avatar,
): { avatar: Avatar; reference: { id: string; url: string } } | undefined {
  const url = primaryUrl(avatar);
  if (!url) return undefined;
  return {
    avatar,
    reference: { id: avatar.id, url },
  };
}

function matchesQuery(avatar: Avatar, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  return [
    avatar.id,
    avatar.name,
    avatar.description,
    avatar.slug,
    avatar.original_filename,
  ].some(
    (value) =>
      typeof value === "string" &&
      value.toLocaleLowerCase().includes(normalizedQuery),
  );
}

export function registerAvatarTools(
  server: McpServer,
  client: SoldyAPIClient,
): void {
  const getAvatar = async (avatar_id: string) => {
    const workspace = client.authorizedWorkspaceId;
    const resp = await client.get<Avatar>("/public/avatar", {
      id: avatar_id,
      ...(workspace ? { workspace_id: workspace } : {}),
    });
    if (resp.code !== 0 && resp.msg_code !== "MATERIAL_FILE_NOT_FOUND")
      return apiError(resp);
    const items = resp.data
      ? [{ ...resp.data, reference: selection(resp.data)?.reference ?? null }]
      : [];
    return jsonResult({
      items,
      match_count: items.length,
      scanned_count: items.length,
      total_available: items.length,
      truncated: false,
    });
  };
  server.tool(
    "get_avatars",
    "Get accessible system and user avatars. Omit filters to browse, supply query and filters to search, or supply avatar_id alone for one exact match. Always returns an items array with generation-ready references. OAuth uses its approved workspace.",
    {
      avatar_id: z
        .string()
        .min(1)
        .optional()
        .describe("Look up this exact avatar ID instead of browsing."),
      query: z
        .string()
        .optional()
        .describe(
          "Case-insensitive match across id, name, description, slug, and original filename. Omit to browse.",
        ),
      source: z.enum(["user", "system"]).optional(),
      workspace_id: z
        .string()
        .optional()
        .describe(
          "Filter user avatars by workspace. OAuth always uses its approved workspace and rejects other workspaces. System avatars remain visible, matching the Soldy picker.",
        ),
      project_id: z
        .string()
        .optional()
        .describe(
          "Filter user avatars by project. System avatars remain visible.",
        ),
      limit: z.number().int().min(1).max(100).optional(),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ avatar_id, query, source, workspace_id, project_id, limit }) => {
      const grantedWorkspace = client.authorizedWorkspaceId;
      if (grantedWorkspace && workspace_id && workspace_id !== grantedWorkspace)
        return errorResult(
          "This connection can only read its approved workspace.",
        );
      if (avatar_id) {
        if (
          [query, source, workspace_id, project_id, limit].some(
            (v) => v !== undefined,
          )
        )
          return errorResult(
            "Use avatar_id alone for exact lookup, or omit it to search with filters.",
          );
        return getAvatar(avatar_id);
      }
      const maxMatches = limit ?? 20;
      const normalizedQuery = query?.trim().toLocaleLowerCase() ?? "";
      const matches: Avatar[] = [];
      let scanned = 0;
      let page = 1;
      let totalAvailable = 0;
      const pageSize = 100;
      const maxPages = 10;

      while (page <= maxPages && matches.length < maxMatches) {
        const params: Record<string, string> = {
          page: String(page),
          page_size: String(pageSize),
        };
        const workspace = grantedWorkspace ?? workspace_id;
        if (workspace) params.workspace_id = workspace;
        if (project_id) params.project_id = project_id;

        const resp = await client.get<Avatar[]>("/public/avatar/list", params);
        if (resp.code !== 0) return apiError(resp);
        const items = resp.data ?? [];
        totalAvailable = resp.page?.total_count ?? items.length;
        scanned += items.length;

        for (const avatar of items) {
          if (source && avatar.source !== source) continue;
          if (!matchesQuery(avatar, normalizedQuery)) continue;
          matches.push(avatar);
          if (matches.length === maxMatches) break;
        }

        if (items.length < pageSize || scanned >= totalAvailable) break;
        page += 1;
      }

      return jsonResult({
        items: matches.map((avatar) => ({
          ...avatar,
          reference: selection(avatar)?.reference ?? null,
        })),
        match_count: matches.length,
        scanned_count: scanned,
        total_available: totalAvailable,
        truncated:
          scanned < totalAvailable ||
          (matches.length === maxMatches && totalAvailable > matches.length),
      });
    },
  );

  if (!client.supportsLocalFileUploads) return;

  server.tool(
    "create_avatar",
    "Upload one local avatar image and create a user avatar object in a single atomic API operation. The response includes a generation-ready `reference: { id, url }`. Use upload_material for product images or temporary presenter references.",
    {
      file_path: z
        .string()
        .min(1)
        .describe(
          "Local image path visible to the MCP process. Relative paths and ~/... are supported.",
        ),
      name: z.string().optional(),
      description: z.string().optional(),
      workspace_id: z
        .string()
        .optional()
        .describe("Workspace override. Defaults to the first workspace."),
      project_id: z.string().optional(),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ file_path, name, description, workspace_id, project_id }) => {
      const workspaceId =
        workspace_id ?? (await client.getDefaultWorkspaceId());
      const fields: Record<string, string> = {
        media_type: "image",
        workspace_id: workspaceId,
      };
      if (name) fields.name = name;
      if (description) fields.description = description;
      if (project_id) fields.project_id = project_id;

      const resp = await client.uploadFile<Avatar>(
        "/public/avatar",
        resolveLocalFilePath(file_path),
        fields,
      );
      if (resp.code !== 0 || !resp.data) {
        return apiError(
          resp,
          resp.data ? { persisted_avatar: resp.data } : undefined,
        );
      }
      const selected = selection(resp.data);
      if (!selected) {
        return errorResult(
          `Avatar ${resp.data.id} was created without a usable image URL.`,
          { avatar: resp.data },
        );
      }
      return jsonResult(selected);
    },
  );
}
