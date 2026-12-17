import { createHash, randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";
import { appAndModel } from "../../ui/resources.js";
import { mediaUrl } from "../../ui/results.js";

import { saveUploadedReference } from "../quick-materials.js";

export const media = z.url({ protocol: /^https$/ });
export const asset = z.object({
  name: z.string().min(1).max(200),
  url: media.optional(),
  thumbnail_url: media.optional(),
  id: z.string().max(200).optional(),
  source_task_id: z.string().max(200).optional(),
});
const entity = z.object({ id: z.string(), name: z.string().nullish() });
const avatarElements = z.array(
  entity.extend({
    media_type: z.string().nullish(),
    volcan_sync_status: z.string().nullish(),
    gcs_url: z.array(z.string()).nullish(),
    thumbnail_url: z.string().nullish(),
  }),
);
const productElements = z.array(
  entity.extend({
    metadata: z
      .object({
        media: z
          .array(
            z
              .object({ type: z.string().nullish(), url: z.string().nullish() })
              .nullable(),
          )
          .nullish(),
      })
      .nullish(),
  }),
);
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
          upload_origin: z.literal("recast_studio").optional(),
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
      async ({ name, mime, base64, upload_origin }) => {
        const bytes = Buffer.from(base64, "base64");
        if (bytes.length > attachmentLimit)
          throw new Error("File exceeds 8 MiB");
        const uploadId = randomUUID();
        const extension =
          mime === "image/jpeg" ? "jpg" : mime.slice("image/".length);
        const response = await client.uploadBlob(
          "/public/material",
          new Blob([new Uint8Array(bytes)], { type: mime }),
          `workspace-${uploadId}.${extension}`,
        );
        if (response.code !== 0)
          throw new Error(response.msg || "Upload failed");
        const stored = await saveUploadedReference(
          client,
          response.data,
          "image",
          bytes.length,
          name,
          uploadId,
          upload_origin,
        );
        const value = { ...stored, name };
        return {
          structuredContent: { material: value },
          content: [{ type: "text", text: JSON.stringify(value) }],
        };
      },
    );
  }

  registerMaterialBrowser(server, client, "studio");
}

export const materialFilters = {
  source: z
    .enum(["uploads", "products", "avatars", "generations"])
    .default("uploads"),
  search: z.string().trim().max(200).default(""),
  page: z.number().int().positive().default(1),
  cursor: z.string().max(2048).optional(),
};
const studioFilters = {
  ...materialFilters,
  source: z
    .enum(["uploads", "products", "avatars", "generations", "elements"])
    .default("uploads"),
  upload_origin: z.literal("recast_studio").optional(),
  avatar_tab: z.enum(["all", "favorites", "my"]).default("all"),
  category: z.enum(["product", "avatar", "all"]).default("all"),
};
const studioQuery = z.object(studioFilters);
type BrowserQuery = z.infer<typeof studioQuery>;
type Material = {
  name: string;
  id?: string;
  source_task_id?: string;
  output_index?: number;
  url?: string | null;
  additional_urls?: string[];
  thumbnail_url?: string | null;
};

// Use an owned identity instead of the display name. Only unslotted results
// and ungrouped product views need a URL discriminator.
function withReference(item: Material, source: BrowserQuery["source"]) {
  const id = item.source_task_id ?? item.id;
  const url = item.url;
  if (!id || !url || !mediaUrl(url) || !/^[a-zA-Z0-9_-]{1,160}$/.test(id))
    return [];
  const kind =
    source === "uploads"
      ? "upload"
      : source === "generations"
        ? "generation"
        : source === "avatars" ||
            (source === "elements" && id.startsWith("avt_"))
          ? "avatar"
          : "product";
  const prefix = {
    upload: "mlib_",
    generation: "imgtask_",
    avatar: "avt_",
    product: "prod_",
  }[kind];
  if (!id.startsWith(prefix) || id === prefix) return [];
  const views = [
    ...new Set(
      (item.additional_urls ?? []).filter((v) => v !== url && mediaUrl(v)),
    ),
  ].slice(0, 29);
  const reference_key =
    kind === "generation" || (source === "elements" && kind === "product")
      ? `${id}_${item.output_index ?? createHash("sha256").update(url).digest("hex").slice(0, 16)}`
      : id;
  return [
    {
      name: item.name,
      ...(mediaUrl(item.thumbnail_url)
        ? { thumbnail_url: item.thumbnail_url }
        : {}),
      token: `@material:[${reference_key}]`,
      reference: {
        reference_key,
        url,
        ...(kind === "upload"
          ? { material_id: id }
          : { source_type: kind, source_id: id }),
        ...(views.length ? { product_urls: views } : {}),
        ...(item.output_index !== undefined
          ? { output_index: item.output_index }
          : {}),
      },
    },
  ];
}

export function registerMaterialBrowser(
  server: McpServer,
  client: SoldyAPIClient,
  surface: "studio" | "directory",
) {
  server.registerTool(
    "get_studio_materials",
    {
      title: "Browse studio media",
      description:
        surface === "directory"
          ? "Browse existing workspace images from uploads, products, avatars, elements or completed tasks. Use page and has_more to continue. Search for completed images by task ID on the current page."
          : "Browse one page of workspace images for Studio cards or Agent workflows. source=uploads reads user uploads with server-side name search; source=products returns saved Marketing products with grouped views; source=avatars browses the Marketing Studio Avatar library by all, favorites, or my; source=elements browses Recast product or avatar images (category=product or avatar) with server-side search; source=generations returns successful image-generation outputs, with search limited to that fetched page. Use has_more and page to continue. Returns usable URLs, thumbnails and source_task_id for generated images; a task ID is not a material ID. Does not upload, select or generate anything.",
      inputSchema: {
        ...studioFilters,
        ...(surface === "studio"
          ? {
              include_references: z
                .boolean()
                .optional()
                .describe(
                  "Return Quick input references and @ tokens. Only name_match=unique has a single exact name in this source. For ambiguous, incomplete or absent matches ask the user to choose.",
                ),
            }
          : {}),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        destructiveHint: false,
      },
      ...(surface === "studio" && { _meta: appAndModel }),
    },
    async (args) => {
      const value = await readMaterials(
        client,
        args,
        surface,
        surface === "studio" && args.include_references === true,
      );
      return {
        structuredContent: value,
        content: [{ type: "text", text: JSON.stringify(value) }],
      };
    },
  );
}

export async function readMaterials(
  client: SoldyAPIClient,
  args: BrowserQuery,
  surface: "studio" | "directory",
  references: boolean,
) {
  const { source, category, page, cursor, avatar_tab, upload_origin } = args;
  const search = references
    ? args.search.replace(/^[@\uFF20]/, "").trim()
    : args.search;
  function format<T extends { items: Material[]; has_more: boolean }>(
    value: T,
    total = value.items.length,
  ) {
    if (!references) return value;
    const items = value.items.flatMap((item) => withReference(item, source));
    // The upstream name filters are fuzzy. Never resolve a visible first
    // result automatically if another page or hidden row may also match.
    const partial =
      source === "generations" ||
      Boolean(cursor) ||
      page !== 1 ||
      value.has_more ||
      items.length < total;
    const exact = items.filter((item) => item.name.trim() === search);
    const nameMatch =
      exact.length > 1
        ? "ambiguous"
        : partial
          ? "incomplete"
          : exact.length === 1
            ? "unique"
            : "none";
    return {
      ...value,
      search,
      items,
      ...(search && { name_match: nameMatch }),
    };
  }
  const workspace = await client.getDefaultWorkspaceId();
  if (source === "elements" || source === "products" || source === "avatars") {
    const avatars =
      source === "avatars" || (source === "elements" && category === "avatar");
    const response = await client.get(
      avatars ? "/public/avatar/list" : "/public/product/list",
      {
        workspace_id: workspace,
        page: String(page),
        page_size: "24",
        ...(search ? { keyword: search } : {}),
        ...(avatars
          ? {
              surface:
                source === "avatars" ? "marketing_studio" : "quick_generation",
              tab: source === "avatars" ? avatar_tab : "all",
            }
          : {}),
      },
    );
    if (response.code !== 0)
      throw new Error(response.msg || "Elements unavailable");
    const items = avatars
      ? avatarElements.parse(response.data ?? []).flatMap((row) => {
          if (
            (row.media_type && row.media_type !== "image") ||
            (source === "elements" &&
              row.volcan_sync_status &&
              !["active", "not_required", "failed"].includes(
                row.volcan_sync_status,
              ))
          )
            return [];
          const url = row.gcs_url?.find(
            (value) => media.safeParse(value).success,
          );
          if (!url) return [];
          return [
            {
              id: row.id,
              name: row.name || "Avatar",
              url,
              ...(media.safeParse(row.thumbnail_url).success
                ? { thumbnail_url: row.thumbnail_url }
                : {}),
            },
          ];
        })
      : productElements.parse(response.data ?? []).flatMap<Material>((row) => {
          const images = (row.metadata?.media ?? []).filter(
            (item) =>
              item &&
              (!item.type || item.type === "image") &&
              media.safeParse(item.url).success,
          );
          if (source === "products") {
            const urls = images.flatMap((item) =>
              item?.url ? [item.url] : [],
            );
            return urls.length
              ? [
                  {
                    id: row.id,
                    name: row.name || "Product",
                    url: urls[0],
                    additional_urls: urls.slice(1),
                  },
                ]
              : [];
          }
          return images.flatMap((item, index) =>
            item?.url
              ? [
                  {
                    id: row.id,
                    name:
                      (row.name || "Product") +
                      (images.length > 1 ? ` · Image ${index + 1}` : ""),
                    url: item.url,
                  },
                ]
              : [],
          );
        });
    const value = {
      source,
      category: avatars ? "avatar" : "product",
      workspace_id: workspace,
      items,
      page,
      has_more:
        response.page?.has_more ??
        (response.page?.total_page !== undefined
          ? page < response.page.total_page
          : page * 24 < (response.page?.total_count ?? 0)),
    };
    return format(
      value,
      Array.isArray(response.data) ? response.data.length : 0,
    );
  }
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
        // The API validates indices against image_urls, not filtered output order.
        const canonical = r?.image_urls?.length ? r.image_urls : [r?.image_url];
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
          const label =
            surface === "studio"
              ? t.prompt?.trim().slice(0, 160) || t.id
              : t.id;
          const name = `${label}${outputs.length > 1 ? ` · ${index + 1}` : ""}`;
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
              ...(references && canonical.includes(o.url)
                ? { output_index: canonical.indexOf(o.url) }
                : {}),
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
    return format(value);
  }
  const response = await client.get("/public/material-library/list", {
    workspace_id: workspace,
    material_type: "image",
    material_role: "user",
    ...(upload_origin ? { upload_origin } : {}),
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
        description_info: z.object({ name: z.string().optional() }).nullish(),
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
  return format(value, rows.length);
}
