import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiResponse, SoldyAPIClient } from "../../api/client.js";
import { formatApiError } from "../../api/errors.js";

type TextContent = { type: "text"; text: string };
type ToolResult = { content: TextContent[]; isError?: boolean };

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  workspace_id: string;
  metadata?: Record<string, unknown> | null;
}

interface ProductExtraction {
  product: {
    name: string;
    description: string;
    source_url: string;
    meta: Record<string, unknown>;
  };
  warnings: { code: string; failed_count: number }[];
}

const PRODUCT_METADATA_SCHEMA = z
  .record(z.string(), z.unknown())
  .describe(
    "Product metadata fields accepted by Core API ProductMeta, such as price, currency, product_url, category, brand, availability, variants, specifications, tags, and selling_points. Do not put top-level name or description here.",
  );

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

function productMeta(
  metadata: Record<string, unknown> | undefined,
  imageUrls: string[] | undefined,
): Record<string, unknown> | undefined {
  const meta = metadata ? { ...metadata } : {};
  if (imageUrls !== undefined) {
    meta.media = imageUrls.map((url) => ({
      type: "image",
      url,
      tags: [],
      description: "",
    }));
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

export function registerProductTools(
  server: McpServer,
  client: SoldyAPIClient,
): void {
  server.tool(
    "parse_product_url",
    "Parse one public product-detail URL into a product draft. This is read/analysis only: it does not create a product object. Returns {product, warnings}. Review product.name, product.description and product.meta, then pass meta as metadata to create_product explicitly. A draft without images requires an upload before creation.",
    {
      product_url: z.string().url().describe("Public product-detail page URL."),
      workspace_id: z
        .string()
        .optional()
        .describe(
          "Workspace override for local connections; OAuth uses its approved workspace.",
        ),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    async ({ product_url, workspace_id }) => {
      const workspaceId =
        workspace_id ?? (await client.getDefaultWorkspaceId());
      const resp = await client.post<ProductExtraction>(
        "/public/product/extract-from-url",
        {
          workspace_id: workspaceId,
          caller: "mcp_product_parse",
          product_url,
        },
        { signal: AbortSignal.timeout(160_000) },
      );
      if (resp.code !== 0 || !resp.data) return apiError(resp);
      return jsonResult(resp.data);
    },
  );

  // Library mutations need separate delegated permissions. URL analysis does not.
  if (client.authorizedWorkspaceId) return;

  server.tool(
    "create_product",
    "Create one product-library object from explicit fields. Uploading and URL parsing are separate operations: pass accessible image URLs or draft fields from parse_product_url.",
    {
      name: z.string().trim().min(1).describe("Product display name."),
      description: z.string().optional(),
      slug: z.string().optional(),
      workspace_id: z
        .string()
        .optional()
        .describe(
          "Workspace override for local connections; OAuth uses its approved workspace.",
        ),
      image_urls: z
        .array(z.string().url())
        .optional()
        .describe(
          "Product image URLs. They are stored as image entries in metadata.media.",
        ),
      metadata: PRODUCT_METADATA_SCHEMA.optional(),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ name, description, slug, workspace_id, image_urls, metadata }) => {
      const workspaceId =
        workspace_id ?? (await client.getDefaultWorkspaceId());
      const resp = await client.post<Product>("/public/product", {
        workspace_id: workspaceId,
        name,
        description,
        slug,
        meta: productMeta(metadata, image_urls),
      });
      if (resp.code !== 0 || !resp.data) return apiError(resp);
      return jsonResult(resp.data);
    },
  );

  server.tool(
    "update_product",
    "Update one product-library object by ID. Only supplied, non-empty fields are merged by the Core API. When image_urls is supplied, it replaces the product's image media while preserving other media types.",
    {
      product_id: z.string().min(1),
      name: z.string().trim().min(1).optional(),
      description: z.string().optional(),
      slug: z.string().optional(),
      image_urls: z
        .array(z.string().url())
        .optional()
        .describe(
          "Replacement product image URLs. Omit to preserve current images.",
        ),
      metadata: PRODUCT_METADATA_SCHEMA.optional(),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ product_id, name, description, slug, image_urls, metadata }) => {
      const resp = await client.put<Product>("/public/product", {
        id: product_id,
        name,
        description,
        slug,
        meta: productMeta(metadata, image_urls),
      });
      if (resp.code !== 0 || !resp.data) return apiError(resp);
      return jsonResult(resp.data);
    },
  );

  server.tool(
    "delete_product",
    "Delete one user-owned product-library object by ID. This is destructive and also removes its project and brand associations; call only after the user has clearly requested deletion.",
    {
      product_id: z.string().min(1),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ product_id }) => {
      const resp = await client.delete("/public/product", {
        params: { id: product_id },
      });
      if (resp.code !== 0) return apiError(resp);
      return jsonResult({ deleted: true, product_id });
    },
  );
}
