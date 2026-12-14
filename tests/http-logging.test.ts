import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createMcpLogger } from "../server/logging.js";
import { createHttpMCPServer } from "../server/transport/http.js";

test("HTTP logs keep the Soldy line format without collecting credentials or healthy probes", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "soldy-mcp-logs-"));
  t.after(() => rm(directory, { recursive: true }));
  const file = join(directory, "mcp.log");
  const server = createHttpMCPServer(
    {
      resource: "http://127.0.0.1/api/v1/mcp",
      issuer: "http://127.0.0.1",
      apiUrl: "http://127.0.0.1",
      webUrl: "http://127.0.0.1",
      log: createMcpLogger(file),
    },
    {
      scopes: ["soldy:workspace", "offline_access"],
      async authorize() {
        throw new Error("Upstream OAuth temporarily unavailable");
      },
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const metadata = "/.well-known/oauth-protected-resource/api/v1/mcp";

  async function status(path: string, init?: RequestInit) {
    const response = await fetch(base + path, init);
    await response.text();
    return response.status;
  }

  for (const agent of ["kube-probe/1.35", "GoogleHC/1.0"]) {
    assert.equal(
      await status(metadata, { headers: { "User-Agent": agent } }),
      200,
    );
  }
  assert.equal(await status(metadata), 200);
  assert.equal(await status("/api/v1/mcp?code=private-query"), 401);
  assert.equal(await status("/private-path"), 404);
  assert.equal(
    await status("/api/v1/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer private-token",
        "Mcp-Session-Id": "private-session",
      },
    }),
    503,
  );

  const lines = (await readFile(file, "utf8")).trimEnd().split("\n");
  assert.equal(lines.length, 4);
  for (const line of lines) {
    assert.match(
      line,
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} - (INFO|WARN|ERROR) - \S+ - MCP - Method: /,
    );
    assert.doesNotMatch(line, /private-/);
  }
  assert.match(
    lines[0],
    / - INFO - .*Path: \/\.well-known\/oauth-protected-resource\/api\/v1\/mcp \| Status: 200/,
  );
  assert.match(lines[1], / - WARN - .*Path: \/api\/v1\/mcp \| Status: 401/);
  assert.match(lines[2], / - WARN - .*Path: <unmatched> \| Status: 404/);
  assert.match(lines[3], / - ERROR - .*Status: 503 \| Latency: \d+\.\dms$/);
});

test("MCP hosts publish robots.txt without opening the API", async (t) => {
  const server = createHttpMCPServer(
    {
      resource: "http://127.0.0.1/mcp",
      issuer: "http://127.0.0.1",
      apiUrl: "http://127.0.0.1",
      webUrl: "http://127.0.0.1",
    },
    {
      scopes: ["soldy:workspace"],
      async authorize() {
        throw new Error("crawlers are not authorized");
      },
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const robots = await fetch(`${base}/robots.txt`, {
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("content-type") ?? "", /^text\/plain/);
  assert.equal(
    await robots.text(),
    "User-agent: *\nDisallow: /mcp\nDisallow: /api/v1/mcp\n",
  );

  const mcp = await fetch(`${base}/mcp`);
  assert.equal(mcp.status, 401);
  await mcp.text();
});

test("logging rotates a full file on the first write after restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "soldy-mcp-logs-"));
  t.after(() => rm(directory, { recursive: true }));
  const file = join(directory, "mcp.log");
  const maxBytes = 10 * 1024 * 1024;
  await writeFile(file, "");
  await truncate(file, maxBytes);

  createMcpLogger(file)("INFO", "MCP started");

  assert.equal((await stat(`${file}.1`)).size, maxBytes);
  assert.match(
    await readFile(file, "utf8"),
    / - INFO - .* - MCP - MCP started\n$/,
  );
});
