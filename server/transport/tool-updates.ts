import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  isInitializeRequest,
  SUPPORTED_PROTOCOL_VERSIONS,
} from "@modelcontextprotocol/sdk/types.js";

// Codex only opens its notification stream when initialize returns a session ID.
// Make that hint portable across replicas. It never replaces OAuth or stores
// client state. Scope it to the authenticated grant, workspace and directory.
function signature(secret: string, identity: string, nonce: string) {
  return createHmac("sha256", secret)
    .update("soldy-mcp-events-v1\0")
    .update(identity)
    .update(nonce)
    .digest("base64url");
}

export function matchesEventSession(
  id: string,
  secret: string,
  identity: string,
) {
  const match = /^events\.([0-9a-f-]{36})\.([\w-]{43})$/.exec(id);
  if (!match) return false;
  return timingSafeEqual(
    Buffer.from(match[2]),
    Buffer.from(signature(secret, identity, match[1])),
  );
}

export function offerEventSession(
  transport: StreamableHTTPServerTransport,
  res: ServerResponse,
  secret: string,
  identity: string,
) {
  const dispatch = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if (
      isInitializeRequest(message) &&
      message.params.clientInfo.name === "codex-mcp-client"
    ) {
      const nonce = randomUUID();
      res.setHeader(
        "Mcp-Session-Id",
        `events.${nonce}.${signature(secret, identity, nonce)}`,
      );
    }
    dispatch?.(message, extra);
  };
}

const changed =
  'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';

// Standalone GETs only carry invalidations. A subsequent tools/list is a
// separate, freshly authorized POST that may reach any replica.
export class ToolUpdates {
  private readonly streams = new Set<ServerResponse>();
  private draining = false;

  subscribe(req: IncomingMessage, res: ServerResponse, expiresAt: number) {
    // Authorization may have outlived the GET. A past close event cannot
    // clean up a subscription added after the client disconnected.
    if (res.destroyed || res.closed || res.writableEnded) return;
    const version = req.headers["mcp-protocol-version"];
    if (
      version !== undefined &&
      (typeof version !== "string" ||
        !SUPPORTED_PROTOCOL_VERSIONS.includes(version))
    ) {
      res.writeHead(400).end();
      return;
    }
    if (!req.headers.accept?.includes("text/event-stream")) {
      res.writeHead(406).end();
      return;
    }
    // Do not repeatedly redirect reconnecting clients back to a retiring pod.
    if (this.draining || this.streams.size >= 1000) {
      res.writeHead(503, { "Retry-After": "30" }).end();
      return;
    }
    const remaining = expiresAt * 1000 - Date.now();
    if (remaining <= 0) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    this.streams.add(res);
    const timer = setInterval(() => {
      if (!res.write(": keepalive\n\n")) res.destroy();
    }, 15_000);
    timer.unref();
    const expiry = setTimeout(() => res.end(), Math.min(remaining, 3_600_000));
    expiry.unref();
    const cleanup = () => {
      if (!this.streams.delete(res)) return;
      clearInterval(timer);
      clearTimeout(expiry);
    };
    res.once("close", cleanup);
    res.once("finish", cleanup);
    res.write(": connected\n\n");
  }

  drain() {
    if (this.draining) return;
    this.draining = true;
    for (const stream of this.streams) stream.end(changed);
  }
}
