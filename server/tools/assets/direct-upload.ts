import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";

const ticketSchema = z.object({
  upload_id: z.uuid(),
  upload_url: z.url({
    protocol: /^https$/,
    hostname: /^storage\.googleapis\.com$/,
  }),
  headers: z.object({
    "x-goog-if-generation-match": z.literal("0"),
    "Content-Type": z.literal("application/octet-stream"),
  }),
  expires_at: z.iso.datetime({ offset: true }),
});
const receipt = z.object({
  id: z.string().startsWith("mlib_"),
  gcs_url: z
    .tuple([z.url({ protocol: /^https$/ })])
    .rest(z.url({ protocol: /^https$/ })),
  material_type: z.enum(["image", "video", "audio"]),
  description_info: z.object({ name: z.string() }),
});
function result(data: Record<string, unknown>) {
  const content: { type: "text"; text: string }[] = [
    { type: "text", text: JSON.stringify(data) },
  ];
  return { structuredContent: data, content };
}

export function materialReceipt(
  material: {
    id: string;
    url: string;
    name: string;
    media_type: string;
    status: string;
  },
  details?: {
    size_bytes: number;
    content_type?: string;
    source_file_id?: string;
  },
) {
  const {
    id: media_id,
    url,
    name: filename,
    media_type: type,
    status,
  } = material;
  const confirmed = { media_id, url, type, status };
  return result({
    ...confirmed,
    ...details,
    filename,
    material,
    reference: { material_id: media_id, url },
    results: [confirmed],
  });
}

export function registerDirectUpload(
  server: McpServer,
  client: SoldyAPIClient,
) {
  server.registerTool(
    "upload_ticket",
    {
      title: "Request a direct material upload",
      description:
        "For a readable user file, request a 15-minute signed URL using its basename and exact byte size. PUT raw bytes with the returned headers and exact Content-Length, without Soldy credentials or multipart encoding. Keep the URL private. Then call upload_complete with upload_id. Only a completed upload has a media_id. JPG/PNG/WebP up to 8 MiB, MP4/MOV/WebM 500 MiB, MP3/WAV/OGG 100 MiB.",
      inputSchema: {
        file_name: z
          .string()
          .min(1)
          .max(255)
          .regex(/^[^/\\]+\.(png|jpe?g|webp|mp4|mov|webm|mp3|wav|ogg)$/i),
        file_size: z
          .number()
          .int()
          .positive()
          .max(500 * 1024 * 1024),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ file_name, file_size }) => {
      const response = await client.post(
        "/public/material-library/upload-ticket",
        {
          workspace_id: await client.getDefaultWorkspaceId(),
          file_name,
          file_size,
        },
      );
      if (response.code !== 0)
        throw new Error(response.msg || "Could not issue upload ticket.");
      const ticket = ticketSchema.parse(response.data);
      return result({
        upload_id: ticket.upload_id,
        expires_at: ticket.expires_at,
        uploads: [
          {
            upload_id: ticket.upload_id,
            upload_url: ticket.upload_url,
            content_type: ticket.headers["Content-Type"],
            headers: ticket.headers,
            method: "PUT",
            instructions:
              "PUT the original bytes with every returned header and exact Content-Length, then call upload_complete with upload_id.",
            expires_in_seconds: Math.max(
              0,
              Math.floor((Date.parse(ticket.expires_at) - Date.now()) / 1000),
            ),
          },
        ],
        parts: [
          {
            partNumber: 1,
            method: "PUT",
            url: ticket.upload_url,
            headers: ticket.headers,
          },
        ],
      });
    },
  );
  server.registerTool(
    "upload_complete",
    {
      title: "Verify and save a direct material upload",
      description:
        "After PUT succeeds, verify the stored bytes and register the material in the ticket workspace. Pass the returned reference object as medias[].value. Retry with the same upload_id within one hour. Does not submit generation or create a Recast reference.",
      inputSchema: { upload_id: z.uuid() },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ upload_id }) => {
      const response = await client.post(
        "/public/material-library/upload-complete",
        { workspace_id: await client.getDefaultWorkspaceId(), upload_id },
      );
      if (response.code !== 0)
        throw new Error(response.msg || "Could not verify material upload.");
      const row = receipt.parse(response.data);
      return materialReceipt({
        id: row.id,
        url: row.gcs_url[0],
        name: row.description_info.name,
        media_type: row.material_type,
        status: "uploaded",
      });
    },
  );
}
