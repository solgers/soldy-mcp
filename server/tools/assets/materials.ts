import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { appAndModel } from "../../ui/resources.js";

import { saveUploadedReference } from "../quick-materials.js";

export const media = z.url({ protocol: /^https$/ });
export const asset = z.object({
  name: z.string().min(1).max(200),
  url: media.optional(),
  thumbnail_url: media.optional(),
  id: z.string().max(200).optional(),
  source_task_id: z.string().max(200).optional(),
});
const attachmentLimit = 8 * 1024 * 1024;
export function registerStudioMaterials(
  server: McpServer,
  client: SoldyAPIClient,
) {
  if (client.acceptsMaterialUpload) {
    server.registerTool(
      "upload_studio_material",
      {
        title: "Upload studio media",
        description:
          "Upload a user-selected JPG, PNG or WebP image (up to 8 MiB) from a Studio card and return its stored URL and optional material ID. Card-only to avoid passing base64 image bytes through the model. Does not create a product, Avatar or generation task.",
        inputSchema: {
          name: z
            .string()
            .min(1)
            .max(200)
            .regex(/^[^/\\]+$/),
          mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
          base64: z
            .string()
            .min(4)
            .max(4 * Math.ceil(attachmentLimit / 3))
            .base64(),
        },
        annotations: {
          readOnlyHint: false,
          openWorldHint: false,
          destructiveHint: false,
        },
        _meta: { ui: { visibility: ["app"] }, "openai/widgetAccessible": true },
      },
      async ({ name, mime, base64 }) => {
        const bytes = Buffer.from(base64, "base64");
        if (bytes.length > attachmentLimit)
          throw new Error("File exceeds 8 MiB");
        const response = await client.uploadBlob(
          "/public/material",
          new Blob([new Uint8Array(bytes)], { type: mime }),
          name,
        );
        if (response.code !== 0)
          throw new Error(response.msg || "Upload failed");
        const stored = await saveUploadedReference(
          client,
          response.data,
          "image",
          bytes.length,
          name,
          randomUUID(),
        );
        const value = { ...stored, name };
        return {
          structuredContent: { material: value },
          content: [{ type: "text", text: JSON.stringify(value) }],
        };
      },
    );
  }

  server.registerTool(
    "list_studio_materials",
    {
      title: "Browse studio media",
      description:
        "Browse one page of workspace images for Studio cards or Agent workflows. source=uploads reads user uploads with server-side name search; source=generations returns successful image-generation outputs, with search limited to that fetched page. Use has_more and page to continue. Returns usable URLs, thumbnails and source_task_id for generated images; a task ID is not a material ID. Does not upload, select or generate anything.",
      inputSchema: {
        source: z.enum(["uploads", "generations"]).default("uploads"),
        search: z.string().trim().max(200).default(""),
        category: z.enum(["product", "avatar", "all"]).default("all"),
        page: z.number().int().positive().default(1),
        cursor: z.string().max(2048).optional(),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      _meta: appAndModel,
    },
    async ({ source, search, category, page, cursor }) => {
      const workspace = await client.getDefaultWorkspaceId();
      if (source === "generations") {
        const response = await client.get("/public/project/image/tasks", {
          workspace_id: workspace,
          page: String(page),
          page_size: "24",
        });
        if (response.code !== 0)
          throw new Error(response.msg || "Generated images unavailable");
        const tasks = z
          .array(
            z.object({
              id: z.string(),
              status: z.string(),
              prompt: z.string().nullish(),
              results: z
                .object({
                  image_urls: z.array(z.string()).nullish(),
                  image_url: z.string().nullish(),
                  thumbnail_url: z.string().nullish(),
                  outputs: z
                    .array(
                      z.object({
                        status: z.string(),
                        url: z.string().nullish(),
                        thumbnail_url: z.string().nullish(),
                      }),
                    )
                    .nullish(),
                })
                .nullish(),
            }),
          )
          .parse(response.data ?? []);
        const items = tasks
          .filter((t) => t.status === "succeeded")
          .flatMap((t) => {
            const r = t.results;
            const outputs = r?.outputs?.length
              ? r.outputs.filter((o) => o.status === "succeeded")
              : (r?.image_urls?.length ? r.image_urls : [r?.image_url]).map(
                  (url, i) => ({
                    url,
                    thumbnail_url: i === 0 ? r?.thumbnail_url : undefined,
                  }),
                );
            return outputs.flatMap((o, index) => {
              if (!media.safeParse(o.url).success) return [];
              const name = `${t.prompt?.trim().slice(0, 160) || t.id}${outputs.length > 1 ? ` · ${index + 1}` : ""}`;
              if (
                search &&
                !`${name} ${t.id}`
                  .toLocaleLowerCase()
                  .includes(search.toLocaleLowerCase())
              )
                return [];
              return [
                {
                  name,
                  url: o.url,
                  source_task_id: t.id,
                  ...(media.safeParse(o.thumbnail_url).success
                    ? { thumbnail_url: o.thumbnail_url }
                    : {}),
                },
              ];
            });
          });
        const value = {
          source,
          items,
          page,
          workspace_id: workspace,
          search_scope: "current_page",
          has_more:
            response.page?.has_more ??
            page * 24 < (response.page?.total_count ?? 0),
        };
        return {
          structuredContent: value,
          content: [{ type: "text", text: JSON.stringify(value) }],
        };
      }
      const response = await client.get("/public/material-library/list", {
        workspace_id: workspace,
        material_type: "image",
        material_role: "user",
        ...(search ? { search, ...(cursor ? { cursor } : {}) } : {}),
        ...(category !== "all" ? { material_category: category } : {}),
        page: String(page),
        page_size: "24",
      });
      if (response.code !== 0)
        throw new Error(response.msg || "Material library unavailable");
      const rows = z
        .array(
          z.object({
            id: z.string(),
            name: z.string().nullish(),
            gcs_url: z.array(z.string()),
            thumbnail_url: z.string().nullish(),
            volcan_sync_status: z.string().nullish(),
            material_info: z
              .array(
                z.object({
                  url: z.string(),
                  original_name: z.string().optional(),
                  thumbnail_url: z.string().optional(),
                }),
              )
              .nullish(),
            description_info: z
              .object({ name: z.string().optional() })
              .nullish(),
          }),
        )
        .parse(response.data ?? []);
      const items = rows
        .filter(
          (row) =>
            !row.volcan_sync_status ||
            ["active", "not_required"].includes(row.volcan_sync_status),
        )
        .flatMap((row) => {
          const url = row.gcs_url.find((u) => media.safeParse(u).success);
          if (!url) return [];
          const info = row.material_info?.find((i) => i.url === url);
          const thumbnail = row.thumbnail_url || info?.thumbnail_url;
          return [
            {
              id: row.id,
              url,
              name:
                row.name ||
                row.description_info?.name ||
                info?.original_name ||
                "Untitled asset",
              ...(media.safeParse(thumbnail).success
                ? { thumbnail_url: thumbnail }
                : {}),
            },
          ];
        });
      const value = {
        source,
        items,
        page,
        workspace_id: workspace,
        next_cursor: response.page?.next_cursor || undefined,
        has_more: search
          ? Boolean(response.page?.has_more && response.page?.next_cursor)
          : page * 24 < (response.page?.total_count ?? 0),
      };
      return {
        structuredContent: value,
        content: [{ type: "text", text: JSON.stringify(value) }],
      };
    },
  );
}
