import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { type TestContext, test } from "node:test";
import {
  CallToolResultSchema,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createHttpMCPServer } from "../server/transport/http.js";
import { ToolUpdates } from "../server/transport/tool-updates.js";

const full = new URL("https://mcp.soldy.test/mcp");
const directory = new URL("/mcp/claude", full);
const metadata = "/.well-known/oauth-protected-resource";
const protocol = "2025-06-18";

async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  return address.port;
}

for (const stateless of [false, true]) {
  test(`directory discovery, tools and authorization are isolated (stateless=${stateless})`, async (t) => {
    const requests: string[] = [];
    const api = createServer((req, res) => {
      requests.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.setHeader("Content-Type", "application/json");
      const data =
        req.url === "/api/v1/public/video/models?surface=quick"
          ? [15, 30].map((max) => ({
              id: `video-${max}`,
              label: `Video ${max}`,
              provider: "fixture",
              modes: ["references"],
              input_profiles: [
                {
                  mode: "references",
                  when: "has_reference_media",
                  params: [
                    { key: "duration", type: "int", min: 4, max, default: 10 },
                    { key: "image_url", type: "file", max_count: 2 },
                  ],
                },
                {
                  mode: "references",
                  when: "no_reference_media",
                  params: [
                    {
                      key: "duration",
                      type: "int",
                      min: 4,
                      max: 10,
                      default: 5,
                    },
                  ],
                },
              ],
            }))
          : { total_balance: 42 };
      res.end(JSON.stringify({ code: 0, data }));
    });
    const apiUrl = `http://127.0.0.1:${await listen(t, api)}`;
    const exchanges: (string | undefined)[] = [];
    const server = createHttpMCPServer(
      {
        resource: full.href,
        issuer: apiUrl,
        allowedOrigins: ["https://claude.ai"],
        apiUrl,
        webUrl: apiUrl,
        stateless,
        eventSessionKey: "local-http-test",
      },
      {
        scopes: ["soldy:workspace"],
        // Simulate an issuer returning the same underlying user and session
        // even on a mismatched exchange. The transport must reject it too.
        async authorize(token, resource) {
          exchanges.push(resource);
          return {
            identity: {
              sub: "user_test",
              org_id: "org_test",
              workspace: "wsp_test",
              workspaceName: "Test",
              client_id: "test",
              sid: "shared",
              exp: 2_000_000_000,
              ...(token === "viewer" && { read_only: true }),
            },
            apiToken: `sdyw.${token}`,
          };
        },
      },
    );
    const port = await listen(t, server);
    async function send(
      path: string,
      rpc?: object,
      headers: Record<string, string> = {},
    ) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: rpc ? "POST" : "GET",
        headers: {
          "X-Forwarded-Host": "unknown.test",
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "Mcp-Protocol-Version": protocol,
          ...headers,
        },
        body: rpc && JSON.stringify(rpc),
      });
      return {
        status: res.status,
        session: res.headers.get("mcp-session-id"),
        challenge: res.headers.get("www-authenticate"),
        body: await res.text(),
      };
    }

    assert.equal(JSON.parse((await send(metadata)).body).resource, full.href);
    for (const url of [directory, full, new URL("/api/v1/mcp", full)]) {
      const path = metadata + url.pathname;
      const info = await send(path);
      assert.equal(info.status, 200);
      assert.equal(JSON.parse(info.body).resource, url.href);
      const challenge = await send(url.pathname);
      assert.equal(challenge.status, 401);
      assert.ok(challenge.challenge?.includes(`"${url.origin}${path}"`));
    }
    assert.equal((await send("/mcp/claude/")).status, 404);
    assert.equal((await send("/api/v1/mcp/claude")).status, 404);
    assert.equal(
      (
        await send(directory.pathname, undefined, {
          Origin: "https://unknown.test",
        })
      ).status,
      403,
    );
    const init = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: protocol,
        capabilities: {},
        clientInfo: { name: "directory-test", version: "1.0.0" },
      },
    };
    const viewer = {
      Authorization: "Bearer viewer",
      Origin: "https://claude.ai",
    };
    const editor = { Authorization: "Bearer editor" };
    assert.equal((await send(full.pathname, init, viewer)).status, 401);
    assert.equal((await send(directory.pathname, init, editor)).status, 401);
    assert.equal((await send("/api/v1/mcp", init, viewer)).status, 401);
    assert.deepEqual(exchanges, [undefined, directory.href, undefined]);

    if (stateless) {
      const codex = await send(
        full.pathname,
        {
          ...init,
          params: {
            ...init.params,
            clientInfo: { name: "codex-mcp-client", version: "1" },
          },
        },
        editor,
      );
      assert.ok(codex.session);
      const switched = await send(
        directory.pathname,
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        {
          ...viewer,
          "Mcp-Session-Id": codex.session,
        },
      );
      assert.equal(switched.status, 404);
      assert.equal(
        (
          await send(full.pathname, undefined, {
            ...editor,
            Accept: "application/json",
          })
        ).status,
        406,
      );
      assert.equal(
        (
          await send(full.pathname, undefined, {
            ...editor,
            "Mcp-Protocol-Version": "invalid",
          })
        ).status,
        400,
      );
    }

    async function connect(url: URL, headers: Record<string, string>) {
      const reply = await send(url.pathname, init, headers);
      assert.equal(reply.status, 200, reply.body);
      assert.equal(
        exchanges.at(-1),
        url === directory ? directory.href : undefined,
      );
      if (!stateless) {
        assert.ok(typeof reply.session === "string");
        headers["Mcp-Session-Id"] = reply.session;
      }
      return async (method: string, params: object = {}) => {
        const response = await send(
          url.pathname,
          { jsonrpc: "2.0", id: 2, method, params },
          headers,
        );
        assert.equal(response.status, 200, response.body);
        const frame = response.body
          .split("\n")
          .find((line) => line.startsWith("data: "));
        return JSON.parse(frame?.slice(6) ?? response.body).result;
      };
    }
    const read = await connect(directory, viewer);
    const write = await connect(full, editor);
    if (!stateless) {
      assert.equal(
        (
          await send(full.pathname, init, {
            ...viewer,
            Authorization: editor.Authorization,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await send(directory.pathname, init, {
            ...editor,
            Authorization: viewer.Authorization,
          })
        ).status,
        403,
      );
    }
    const { tools } = ListToolsResultSchema.parse(await read("tools/list"));
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "get_hook_presets",
      "get_marketing_templates",
      "get_quick_models",
      "get_quick_tasks",
      "get_recast_templates",
      "get_studio_generation_status",
      "get_studio_materials",
      "get_workspaces",
    ]);
    for (const tool of tools) {
      assert.ok(tool.title, tool.name);
      assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
      assert.equal(tool.annotations?.destructiveHint, false, tool.name);
    }
    const normal = ListToolsResultSchema.parse(
      await write("tools/list"),
    ).tools.map((tool) => tool.name);
    assert.ok(normal.includes("create_video") && normal.includes("load_skill"));
    for (const name of [
      "get_models",
      "get_quote",
      "get_tasks",
      "jobs_wait",
      "get_marketing_templates",
      "get_hook_presets",
      "show_materials",
      "show_generation_by_ids",
      "create_audio",
      "create_image_batch",
      "create_video_batch",
      "create_audio_batch",
    ])
      assert.ok(normal.includes(name), name);
    for (const name of [
      "show_marketing_studio",
      "show_marketing_presets",
      "show_hook_presets",
      "get_quick_models",
      "get_quick_quote",
      "get_quick_tasks",
    ])
      assert.ok(!normal.includes(name), name);
    for (const name of [
      "get_models",
      "get_quote",
      "get_tasks",
      "jobs_wait",
      "get_audio_voices",
      "upload_audio",
      "create_audio",
      "create_image_batch",
      "create_video_batch",
      "create_audio_batch",
      "create_video",
      "create_image",
      "create_marketing_video",
      "create_recast_video",
      "delete_quick_task",
      "upload_ticket",
      "select_workspace",
      "load_skill",
      "show_materials",
      "show_generation_by_ids",
    ]) {
      const blocked = CallToolResultSchema.parse(
        await read("tools/call", { name, arguments: {} }),
      );
      assert.equal(blocked.isError, true, name);
      assert.match(JSON.stringify(blocked.content), /not found/i);
    }
    const account = CallToolResultSchema.parse(
      await read("tools/call", {
        name: "get_workspaces",
        arguments: { include_balance: true },
      }),
    );
    assert.equal(account.structuredContent?.available_credits, 42);
    // Identical capability decisions on both HTTP endpoints, without generation permissions.
    for (const invoke of [read, write]) {
      const lookup = CallToolResultSchema.parse(
        await invoke("tools/call", {
          name: invoke === read ? "get_quick_models" : "get_models",
          arguments: {
            media_type: "video",
            duration: 23,
            inputs: { image: 1 },
          },
        }),
      );
      assert.ok(!lookup.isError, JSON.stringify(lookup.content));
      const matches =
        invoke === read
          ? lookup.structuredContent?.items
          : lookup.structuredContent?.models;
      assert.ok(Array.isArray(matches));
      assert.deepEqual(
        matches.map((item) => item.id),
        ["video-30"],
      );
      assert.equal(matches[0].input_profiles.length, 1);
      assert.equal(matches[0].input_profiles[0].when, "has_reference_media");
      assert.deepEqual(lookup.structuredContent?.exclusions, [
        {
          id: "video-15",
          reasons: ["references/has_reference_media: duration maximum 15"],
        },
      ]);
    }
    assert.deepEqual(requests, [
      "GET /api/v1/public/credits/wallet?view=balance Bearer sdyw.viewer",
      "GET /api/v1/public/video/models?surface=quick Bearer sdyw.viewer",
      "GET /api/v1/public/video/models?surface=quick Bearer sdyw.editor",
    ]);
  });
}

test(
  "a notification GET closed during authorization never subscribes",
  { timeout: 5000 },
  async (t) => {
    const updates = new ToolUpdates();
    const server = createServer((req, res) => {
      res.once("close", () => {
        // Resume the delayed authorization after the disconnect.
        updates.subscribe(req, res, Date.now() / 1000 + 60);
        server.emit("checked", res.headersSent);
      });
      req.socket.destroy();
    });
    const port = await listen(t, server);
    const checked = once(server, "checked");
    await assert.rejects(
      fetch(`http://127.0.0.1:${port}/mcp`, {
        headers: { Accept: "text/event-stream" },
      }),
    );
    assert.deepEqual(await checked, [false]);
    updates.drain();
  },
);
