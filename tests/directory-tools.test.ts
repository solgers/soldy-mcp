import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../server/server.js";

test("directory lookups return only public catalog fields and authorized task summaries", async (t) => {
  const workspace = { id: "w1", name: "Store" };
  const image = "https://cdn-external.soldy.ai/asset.jpg";
  const video = "https://cdn-external.soldy.ai/preview.mp4";
  const task = {
    id: "q1",
    status: "succeeded",
    prompt: "private-prompt",
    input_assets: { image: "private-input" },
    results: { image_url: image, extra: "private-result" },
  };
  const fixtures: Record<string, unknown> = {
    "project/image/tasks": [task],
    "project/image/lineage/q1": [task, { ...task, id: "private-sibling" }],
    "project/image/lineage/missing": [task],
    "project/seedance/task": {
      ...task,
      result: { target_url: video, key: "private-key" },
    },
    "recast/tasks/r1": {
      id: "r1",
      status: "succeeded",
      current_stage: "done",
      project_id: "private-project",
      result_url: video,
      reserved_credit_cost: 12,
      charged_cost: 12,
    },
    "image/models": [
      { id: "m1", label: "Model", params: [{ key: "private-setting" }] },
    ],
    "video/models": [
      {
        id: "hidden-profile",
        label: "Legacy",
        input_profiles: [{ mode: "private-mode" }],
      },
      {
        id: "m2",
        label: "Video",
        modes: ["text_to_video"],
        params: [
          {
            key: "duration",
            type: "int",
            min: 4,
            max: 30,
            default: 10,
            internal: "private-data",
          },
          { key: "resolution", type: "int", values: ["480", "720"] },
          { key: "private-setting", type: "string" },
        ],
      },
    ],
    "hook-templates/presets": [
      {
        id: "h1",
        name: "Hook",
        content: "private-hook",
        fake_content: "private-display",
      },
    ],
    "marketing/templates": [
      {
        id: "t1",
        template_key: "Bag",
        recreate_payload: { prompt: "private-recipe" },
      },
    ],
    "recast/templates": [
      {
        id: "r1",
        name: "Bag",
        description: "",
        video_url: video,
        recreate_payload: { prompt: "private-recipe", model: "m1" },
      },
    ],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      assert.equal(init.method ?? "GET", "GET");
      assert.equal(
        new Headers(init.headers).has("X-Soldy-Model-Surface"),
        false,
      );
      const path = url.pathname.replace(/^\/api\/v1\/public\//, "");
      assert.ok(Object.hasOwn(fixtures, path), path);
      assert.equal(
        new Headers(init.headers).get("authorization"),
        path === "recast/templates" ? null : "Bearer token",
      );
      if (path.startsWith("project/image/"))
        assert.equal(url.searchParams.get("workspace_id"), workspace.id);
      if (path === "video/models")
        assert.equal(url.searchParams.get("surface"), "quick");
      return Response.json({
        code: 0,
        data: fixtures[path],
        page: { total_count: 1, page_index: 1, total_page: 1 },
      });
    },
  );

  const { server } = createServer(
    "https://api.example.test",
    async () => "token",
    undefined,
    undefined,
    {
      authorizedWorkspace: workspace,
      readOnly: true,
      bearer: true,
    },
  );
  const client = new Client({ name: "directory-test", version: "1" });
  const [front, back] = InMemoryTransport.createLinkedPair();
  await server.connect(back);
  await client.connect(front);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  async function lookup(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, JSON.stringify(response.content));
    assert.doesNotMatch(
      JSON.stringify(response),
      /private-|status_tool|_meta|(?:open|show)_\w+_result/,
    );
    assert.ok(response.structuredContent);
    const text = JSON.stringify(response.structuredContent);
    assert.deepEqual(response.content, [{ type: "text", text }]);
    return JSON.parse(text);
  }

  const imageArgs = { media_type: "image" };
  for (const args of [imageArgs, { ...imageArgs, task_id: "q1" }]) {
    assert.deepEqual(await lookup("get_quick_tasks", args), {
      items: [{ id: "q1", status: "succeeded", urls: [image] }],
      page: 1,
      total_count: 1,
    });
  }
  const missing = await client.callTool({
    name: "get_quick_tasks",
    arguments: { ...imageArgs, task_id: "missing" },
  });
  assert.equal(missing.isError, true);
  assert.doesNotMatch(JSON.stringify(missing), /private-|asset.jpg/);

  assert.match(
    JSON.stringify(
      await lookup("get_studio_materials", { source: "generations" }),
    ),
    /asset.jpg/,
  );
  for (const [studio, task_id] of [
    ["marketing", "s1"],
    ["recast", "r1"],
  ]) {
    assert.deepEqual(
      await lookup("get_studio_generation_status", { studio, task_id }),
      { studio, task_id, status: "succeeded", urls: [video] },
    );
  }
  assert.deepEqual(await lookup("get_quick_models", imageArgs), {
    ...imageArgs,
    items: [{ id: "m1", label: "Model" }],
  });
  assert.deepEqual(await lookup("get_quick_models", { media_type: "video" }), {
    media_type: "video",
    items: [
      { id: "hidden-profile", label: "Legacy", input_profiles: [] },
      {
        id: "m2",
        label: "Video",
        modes: ["text_to_video"],
        params: [
          { key: "duration", type: "int", min: 4, max: 30, default: 10 },
          { key: "resolution", type: "int", values: ["480", "720"] },
        ],
      },
    ],
  });
  for (const resolution of [720, "720", "720p"]) {
    const matches = await lookup("get_quick_models", {
      media_type: "video",
      model: "m2",
      resolution,
    });
    assert.match(JSON.stringify(matches), /"items":\[\{"id":"m2"/);
  }
  const incompatible = await lookup("get_quick_models", {
    media_type: "video",
    duration: 31,
  });
  assert.match(
    JSON.stringify(incompatible),
    /"items":\[\].*exclusions.*duration.*30/,
  );
  assert.deepEqual(await lookup("get_hook_presets", {}), {
    items: [{ hook_id: "h1", name: "Hook" }],
    page: 1,
    total_count: 1,
  });
  assert.deepEqual(await lookup("get_marketing_templates", {}), {
    items: [{ marketing_template_id: "t1", name: "Bag" }],
    page: 1,
    total_count: 1,
  });
  assert.deepEqual(await lookup("get_recast_templates", { name: "Bag" }), {
    matches: [{ name: "Bag", template_id: "r1", preview: video }],
    page: { total_count: 1, page_index: 1, total_page: 1 },
  });
});
