#!/usr/bin/env node
import { z } from "zod";
import { soldyOAuth } from "./auth/soldy.js";
import { createMcpLogger } from "./logging.js";
import { createHttpMCPServer } from "./transport/http.js";

const httpUrl = z.url().refine((value) => {
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  );
}, "Use HTTPS, or HTTP on loopback for local development");
const env = z
  .object({
    SOLDY_MCP_URL: httpUrl,
    SOLDY_API_URL: httpUrl,
    SOLDY_WEB_URL: httpUrl,
    PORT: z.coerce.number().int().min(1).max(65535),
    HOST: z.string().default("127.0.0.1"),
    SOLDY_MCP_API_SECRET: z.string().min(32),
    SOLDY_MCP_ALLOWED_ORIGINS: z.string().default("https://chatgpt.com"),
    SOLDY_MCP_LOG_FILE: z.string().min(1).optional(),
  })
  .parse(process.env);

const log = createMcpLogger(env.SOLDY_MCP_LOG_FILE);
const base = {
  resource: env.SOLDY_MCP_URL,
  apiUrl: env.SOLDY_API_URL.replace(/\/$/, ""),
  webUrl: env.SOLDY_WEB_URL.replace(/\/$/, ""),
  allowedOrigins: env.SOLDY_MCP_ALLOWED_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  log,
};
const http = createHttpMCPServer(
  { ...base, issuer: new URL(base.apiUrl).origin },
  soldyOAuth(base.apiUrl, env.SOLDY_MCP_API_SECRET),
);
http.listen(env.PORT, env.HOST, () =>
  log("INFO", `Soldy OAuth MCP listening at ${env.SOLDY_MCP_URL}`),
);
const shutdown = () => {
  http.close();
  http.closeAllConnections();
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
