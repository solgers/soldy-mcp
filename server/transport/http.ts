import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { OAuthExchangeError, type OAuthIdentity } from "../auth/soldy.js";
import type { McpLog } from "../logging.js";
import { createServer } from "../server.js";
import { grantAttribution, observeUsage, type Usage } from "../usage.js";
import {
  matchesEventSession,
  offerEventSession,
  ToolUpdates,
} from "./tool-updates.js";

interface TransportConfig {
  eventSessionKey?: string;
  captureUsage?: Usage;
  stateless?: boolean;
  issuer: string;
  resource: string;
  apiUrl: string;
  webUrl: string;
  allowedOrigins?: string[];
  log?: McpLog;
}

function identityKey(identity: OAuthIdentity): string {
  return JSON.stringify([
    identity.sub,
    identity.org_id,
    identity.client_id,
    identity.sid,
    identity.workspace,
    identity.read_only === true,
  ]);
}

type Authorization = {
  authorize(
    token: string,
    directoryResource?: string,
  ): Promise<{ identity: OAuthIdentity; apiToken: string }>;
  scopes: string[];
};

export function createHttpMCPServer(
  config: TransportConfig,
  oauth: Authorization,
) {
  const updates = new ToolUpdates();
  const context = new AsyncLocalStorage<{ apiToken: string }>();
  const attribution = config.stateless ? grantAttribution() : undefined;
  const endpoint = new URL(config.resource);
  const metadataRoot = "/.well-known/oauth-protected-resource";
  // Serve aliases directly: redirects can lose POST bodies or auth headers.
  const paths = new Set([endpoint.pathname]);
  if (endpoint.pathname === "/mcp") paths.add("/api/v1/mcp");
  if (endpoint.pathname === "/api/v1/mcp") paths.add("/mcp");
  // One HTTP listener and one issuer. The directory path is a separate
  // OAuth resource, never an alias of the full connector.
  const directory = new URL("/mcp/claude", endpoint);
  if (endpoint.pathname === directory.pathname)
    throw new Error("SOLDY_MCP_URL must point to the full connector");
  if (paths.has("/mcp")) paths.add(directory.pathname);
  const robotsPath = "/robots.txt";
  const metadataPath = (path: string) =>
    metadataRoot + (path === "/" ? "" : path);
  const metadata = new Map([[metadataRoot, config.resource]]);
  for (const path of paths) {
    metadata.set(
      metadataPath(path),
      path === endpoint.pathname
        ? config.resource
        : new URL(path, endpoint).href,
    );
  }
  const sessions = new Map<
    string,
    {
      transport: StreamableHTTPServerTransport;
      server: ReturnType<typeof createServer>["server"];
      identity: string;
      touchedAt: number;
    }
  >();

  function json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(body));
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ): Promise<void> {
    // Cloudflare prepends "User-agent: * / Allow: /" for the whole zone.
    // A longer Disallow wins for these paths only, and leaves the training
    // crawler groups in that managed file unchanged.
    if (path === robotsPath && req.method === "GET") {
      res
        .writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
        })
        .end("User-agent: *\nDisallow: /mcp\nDisallow: /api/v1/mcp\n");
      return;
    }
    const origin = req.headers.origin;
    if (
      origin &&
      ![endpoint.origin, ...(config.allowedOrigins ?? [])].includes(origin)
    ) {
      json(res, 403, { error: "Origin is not allowed" });
      return;
    }
    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Mcp-Session-Id, WWW-Authenticate, Mcp-Protocol-Version",
    );
    if (req.method === "OPTIONS") {
      res
        .writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers":
            "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
        })
        .end();
      return;
    }
    const resource = metadata.get(path);
    if (resource && req.method === "GET") {
      json(res, 200, {
        resource,
        authorization_servers: [config.issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: oauth.scopes,
        resource_name:
          resource === directory.href ? "Soldy (read-only)" : "Soldy AI",
      });
      return;
    }
    if (!paths.has(path)) {
      json(res, 404, { error: "Not found" });
      return;
    }
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    const readOnly = path === directory.pathname;
    let identity: OAuthIdentity;
    let apiToken: string;
    try {
      if (!token) throw new OAuthExchangeError(401);
      ({ identity, apiToken } = await oauth.authorize(
        token,
        readOnly ? directory.href : undefined,
      ));
      // Also fail closed when a previous version of the issuer handles the exchange.
      if ((identity.read_only === true) !== readOnly)
        throw new OAuthExchangeError(401);
    } catch (error) {
      const status = error instanceof OAuthExchangeError ? error.status : 503;
      if (status === 401) {
        const metadataUrl = new URL(metadataPath(path), endpoint).href;
        res.setHeader(
          "WWW-Authenticate",
          `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
        );
      }
      json(res, status, {
        error:
          status === 401
            ? "OAuth authorization is required"
            : "Soldy authorization is temporarily unavailable",
      });
      return;
    }
    const sessionId = req.headers["mcp-session-id"];
    if (Array.isArray(sessionId)) {
      json(res, 400, { error: "Invalid session header" });
      return;
    }
    const key = identityKey(identity);
    const eventSession =
      config.stateless &&
      sessionId &&
      config.eventSessionKey &&
      matchesEventSession(sessionId, config.eventSessionKey, key);
    let session = sessionId ? sessions.get(sessionId) : undefined;
    if (sessionId && !session && !eventSession) {
      json(res, 404, { error: "MCP session expired; reconnect" });
      return;
    }
    if (session && session.identity !== key) {
      json(res, 403, { error: "MCP session belongs to another authorization" });
      return;
    }
    if (!session && req.method !== "POST") {
      if (config.stateless) {
        if (req.method === "GET") {
          updates.subscribe(req, res, identity.exp);
          return;
        }
        res.setHeader("Allow", "GET, POST, OPTIONS");
        json(res, 405, { error: "Unsupported MCP method" });
      } else {
        json(res, 400, { error: "Initialize an MCP session first" });
      }
      return;
    }
    if (!session) {
      if (sessions.size >= 1000) {
        json(res, 503, { error: "MCP session capacity reached" });
        return;
      }
      const { server } = createServer(
        config.apiUrl,
        async () => {
          const auth = context.getStore();
          if (!auth) throw new Error("No request-scoped OAuth authorization");
          return auth.apiToken;
        },
        config.webUrl,
        undefined,
        {
          bearer: true,
          readOnly,
          requireWorkspaceSelection: true,
          authorizedWorkspace: {
            id: identity.workspace,
            name: identity.workspaceName,
          },
        },
        config.stateless,
      );
      const entry = {
        server,
        identity: key,
        touchedAt: Date.now(),
        transport: new StreamableHTTPServerTransport({
          sessionIdGenerator: config.stateless ? undefined : randomUUID,
          onsessioninitialized: (id) => {
            sessions.set(id, entry);
          },
          onsessionclosed: (id) => {
            sessions.delete(id);
            void entry.server.close();
          },
          // A tool can ask for input while its request is still in flight.
          enableJsonResponse: false,
        }),
      };
      await server.connect(entry.transport);
      if (config.stateless && config.eventSessionKey) {
        offerEventSession(entry.transport, res, config.eventSessionKey, key);
      }
      if (config.captureUsage)
        observeUsage(
          server,
          entry.transport,
          identity,
          config.captureUsage,
          attribution?.(key, req.headers["user-agent"]),
        );
      session = entry;
    }
    session.touchedAt = Date.now();
    const current = session;
    res.once("close", () => {
      if (!current.transport.sessionId) void current.server.close();
    });
    await context.run({ apiToken }, () =>
      current.transport.handleRequest(req, res),
    );
  }

  const http = createHttpServer((req, res) => {
    const startedAt = performance.now();
    let route = "<unmatched>";
    res.once("close", () => {
      const { log } = config;
      if (!log) return;
      const status = res.headersSent ? res.statusCode : 0;
      const healthyProbe =
        status === 200 &&
        res.writableFinished &&
        req.method === "GET" &&
        metadata.has(route) &&
        /^(kube-probe\/|GoogleHC\/)/.test(req.headers["user-agent"] ?? "");
      if (healthyProbe) return;
      const level =
        status >= 500
          ? "ERROR"
          : status >= 400 || !res.writableFinished
            ? "WARN"
            : "INFO";
      const latency = (performance.now() - startedAt).toFixed(1);
      const result = res.writableFinished ? "" : " | Connection closed early";
      log(
        level,
        `Method: ${req.method} | Path: ${route} | Status: ${status} | Latency: ${latency}ms${result}`,
      );
    });
    async function dispatch() {
      // Never use forwarded/untrusted Host headers to build OAuth endpoints.
      const path = new URL(req.url ?? "/", endpoint.origin).pathname;
      if (path === robotsPath || paths.has(path) || metadata.has(path)) {
        route = path;
      }
      await handle(req, res, path);
    }
    void dispatch().catch(() => {
      if (!res.headersSent) json(res, 500, { error: "MCP request failed" });
      else res.end();
    });
  });
  const cleanup = setInterval(() => {
    for (const [id, session] of sessions) {
      if (Date.now() - session.touchedAt > 60 * 60 * 1000) {
        sessions.delete(id);
        void session.server.close();
      }
    }
  }, 60000);
  cleanup.unref();
  http.once("close", () => {
    clearInterval(cleanup);
    for (const session of sessions.values()) void session.server.close();
    sessions.clear();
  });
  return Object.assign(http, { drainToolUpdates: () => updates.drain() });
}
