// Exercise the archive itself: the checkout may contain views omitted from "files".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "soldy-mcp-package-"));
const client = new Client({ name: "package-smoke", version: "1" });

// Exercise the complete packaged card, including the renewal callback it passes
// to the shared download control. No credentials or network are involved.
async function checkQuickRenewal(card: Script, kind: "image" | "video") {
  const task = {
    job_id: kind === "video" ? "vidtask_clip" : "imgtask_photo",
    status_tool: "show_quick_result",
    status: "succeeded",
    kind,
    media_variant: "original",
    media_expires_at: new Date(0).toISOString(),
    urls: ["https://storage.googleapis.com/private/expired"],
  };
  const fresh = "https://storage.googleapis.com/private/renewed";
  const calls: unknown[] = [];
  const fetched: string[] = [];
  const saved: string[] = [];
  const handlers = new Map<string, () => Promise<void>>();
  const element = {
    src: "",
    download: "",
    click() {
      saved.push(this.download);
    },
    remove() {},
    dataset: {},
    querySelector() {
      return element;
    },
    querySelectorAll() {
      return [];
    },
    prepend() {},
    insertBefore() {},
    setAttribute() {},
    replaceChildren() {},
    replaceWith() {},
    append() {},
    classList: { add() {}, toggle() {} },
    style: { setProperty() {} },
    addEventListener(event: string, action: () => Promise<void>) {
      handlers.set(event, action);
    },
  };
  let authorized = true;
  card.runInNewContext({
    URL,
    clearTimeout,
    setTimeout: (callback: () => void, delay: number) =>
      setTimeout(callback, delay).unref(),
    ResizeObserver: class {
      observe() {}
    },
    document: {
      createElement: () => element,
      createElementNS: () => element,
      getElementById: () => element,
      querySelector: () => element,
    },
    window: {
      parent: { postMessage() {} },
      addEventListener() {},
      openai: {
        toolOutput: task,
        async callTool(name: string, args: unknown) {
          calls.push([name, args]);
          return {
            structuredContent: {
              ...task,
              media_variant: authorized ? "original" : "watermarked",
              media_expires_at: new Date(Date.now() + 60_000).toISOString(),
              urls: [
                authorized
                  ? fresh
                  : "https://storage.googleapis.com/public/marked",
              ],
            },
          };
        },
      },
    },
    fetch(url: URL) {
      fetched.push(url.href);
      if (!authorized) return new Response(null, { status: 403 });
      return new Response("fixture", {
        headers: {
          "content-type": kind === "video" ? "video/mp4" : "image/png",
        },
      });
    },
  });
  const click = handlers.get("click");
  const previewError = handlers.get("error");
  assert.ok(click && previewError);
  await click();
  assert.deepEqual(structuredClone(calls), [
    ["show_quick_result", { job_id: task.job_id, media_type: kind }],
  ]);
  assert.deepEqual(fetched, [fresh]);
  assert.deepEqual(saved, [
    `soldy-${task.job_id}-1.${kind === "video" ? "mp4" : "png"}`,
  ]);
  await previewError();
  assert.equal(element.src, fresh);
  await previewError();
  assert.equal(calls.length, 2);
  authorized = false;
  await click();
  assert.equal(calls.length, 3);
  assert.deepEqual(fetched, [fresh, fresh]);
  assert.equal(saved.length, 1);
}

try {
  execFileSync("bun", ["pm", "pack", "--destination", temp], { cwd: root });
  const archive = readdirSync(temp).find((name) => name.endsWith(".tgz"));
  assert.ok(archive, "Expected a package archive");
  execFileSync("tar", ["-xzf", join(temp, archive), "-C", temp]);
  const installed = join(temp, "package");
  // Reuse installed dependencies. All Soldy code and views come from the archive.
  symlinkSync(
    join(root, "node_modules"),
    join(installed, "node_modules"),
    "junction",
  );
  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(installed, manifest.bin.soldy), "mcp"],
      cwd: temp,
      env: {
        SOLDY_API_KEY: "package-test",
        SOLDY_API_URL: "http://api.invalid",
      },
    }),
  );
  const { tools } = await client.listTools();
  for (const name of [
    "show_marketing_studio",
    "show_marketing_presets",
    "show_hook_presets",
  ]) {
    assert.ok(!tools.some((tool) => tool.name === name), name);
  }
  for (const name of [
    "open_marketing_studio",
    "open_marketing_presets",
    "open_hook_presets",
  ]) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool, `Missing packaged Studio tool ${name}`);
    assert.ok(tool._meta?.["openai/outputTemplate"], name);
  }
  for (const name of [
    "get_marketing_templates",
    "get_hook_presets",
    "get_marketing_quote",
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Missing packaged tool ${name}`);
    assert.equal(tool.annotations?.readOnlyHint, true, name);
    assert.equal(tool._meta?.["openai/outputTemplate"], undefined, name);
  }
  for (const tool of tools) {
    assert.doesNotMatch(
      JSON.stringify(tool.inputSchema),
      /"task_ids?"/,
      tool.name,
    );
  }
  for (const name of ["get_models", "get_quote", "get_tasks", "jobs_wait"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Missing packaged tool ${name}`);
    assert.equal(tool.annotations?.readOnlyHint, true, name);
    if (name === "get_quote" || name === "get_models") {
      assert.ok(tool.inputSchema.properties?.type);
      assert.ok(tool.inputSchema.properties?.media_type);
      assert.ok(
        tool.inputSchema.properties[
          name === "get_quote" ? "params" : "model_id"
        ],
      );
      const invalid = await client.callTool({ name, arguments: {} });
      assert.equal(invalid.isError, true);
    } else
      assert.ok(
        tool.inputSchema.required?.includes(
          name === "jobs_wait" ? "jobs" : "media_type",
        ),
        name,
      );
    assert.equal(tool._meta?.["openai/outputTemplate"], undefined, name);
  }
  const models = tools.find((tool) => tool.name === "get_models");
  assert.ok(models?.inputSchema.properties);
  assert.deepEqual(models.inputSchema.properties.media_type, {
    type: "string",
    enum: ["image", "video", "audio"],
  });
  assert.ok(!("catalog" in models.inputSchema.properties));
  for (const name of [
    "create_image_batch",
    "create_video_batch",
    "create_audio_batch",
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Missing packaged tool ${name}`);
    assert.equal(tool.annotations?.destructiveHint, true, name);
    assert.equal(tool._meta?.["openai/outputTemplate"], undefined, name);
    assert.equal(tool._meta?.ui, undefined, name);
    assert.equal(tool.annotations?.idempotentHint, false, name);
    for (const key of ["requests", "billing", "confirmed"])
      assert.ok(
        tool.inputSchema.required?.includes(key),
        `${name} requires ${key}`,
      );
  }
  const pluginArchive = join(temp, "soldy-clawhub.zip");
  execFileSync(
    process.execPath,
    ["scripts/package-clawhub.mjs", pluginArchive],
    { cwd: root },
  );
  const archiveFiles = execFileSync("unzip", ["-Z1", pluginArchive], {
    encoding: "utf8",
  });
  assert.doesNotMatch(
    archiveFiles,
    /references\/(?:quick|audio|garment|ugc)\.md/,
  );
  const helper = "skills/soldy/scripts/patch-skill.mjs";
  assert.deepEqual(
    execFileSync("unzip", ["-p", pluginArchive, helper]),
    readFileSync(join(root, helper)),
  );
  const standalone = join(temp, "clawhub");
  execFileSync("unzip", [
    "-q",
    pluginArchive,
    "skills/soldy/scripts/*",
    "-d",
    standalone,
  ]);
  for (const cwd of [installed, standalone]) {
    // Use plain Node so the source checkout's TS loader cannot mask missing files.
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      import { planPlatformEdits } from "./${helper}";
      const before = 'estimate_audio_cost({"params":{"model":"demo","prompt":"hello","voice_id":"demo","voice_type":"preset"}})';
      const preview = files => planPlatformEdits(
        {"SKILL.md":before, ...files},
        [{file:"SKILL.md", line:1, before}], ["get_quote"]);
      assert.equal(preview({}).edits.length, 1);
      assert.equal(preview({"example.html":"https://example.invalid/a?v=1&#38;Signature=dummy"}).edits.length, 0);
    `,
      ],
      { cwd },
    );
  }
  for (const file of [
    "SKILL.md",
    "references/marketing.md",
    "references/recast.md",
    "references/hooks.md",
    "references/material.md",
    "references/media.md",
    "references/convert-skill.md",
  ]) {
    const path = join("skills/soldy", file);
    assert.equal(
      execFileSync("unzip", ["-p", pluginArchive, path], { encoding: "utf8" }),
      readFileSync(join(root, path), "utf8"),
      `ClawHub archive is missing or has stale content for ${file}`,
    );
    const result = await client.callTool({
      name: "load_skill",
      arguments: file === "SKILL.md" ? {} : { file },
    });
    assert.ok(!result.isError, file);
    assert.deepEqual(result.content, [
      {
        type: "text",
        text: readFileSync(join(root, "skills/soldy", file), "utf8"),
      },
    ]);
    const command =
      /^references\/(marketing|hooks|recast|convert-skill)\.md$/.exec(
        file,
      )?.[1];
    if (command) {
      const byCommand = await client.callTool({
        name: "load_skill",
        arguments: {
          command:
            command === "convert-skill"
              ? "/convert-skill"
              : `/${command}-studio`,
        },
      });
      assert.ok(!byCommand.isError, command);
      assert.deepEqual(byCommand.content, result.content);
    }
  }
  assert.equal(client.getServerCapabilities()?.prompts, undefined);
  const { resources } = await client.listResources();
  assert.ok(
    resources.some((r) => r.uri === "ui://soldy/marketing-studio.html"),
  );
  assert.ok(readdirSync(join(installed, "web/src")).includes("marketing"));
  for (const name of [
    "recast-showcases",
    "generation-result",
    "batch-results",
    "voices",
    "materials",
  ]) {
    assert.ok(resources.some((r) => r.uri === `ui://soldy/${name}.html`));
  }
  assert.ok(resources.every((r) => !/-v\d+\.html$/.test(r.uri)));
  for (const resource of resources.filter(
    (r) => r.mimeType === "text/html;profile=mcp-app",
  )) {
    const { contents } = await client.readResource({ uri: resource.uri });
    const page = contents[0];
    assert.ok(page && "text" in page, resource.uri);
    const script = page.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(script, resource.uri);
    const card = new Script(script);
    if (resource.uri === "ui://soldy/generation-result.html") {
      await checkQuickRenewal(card, "video");
      await checkQuickRenewal(card, "image");
    }
  }
  // Edit the temporary installation, never the developer's working tree.
  const liveClient = new Client({ name: "live-view-test", version: "1" });
  try {
    await liveClient.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(installed, manifest.bin.soldy), "mcp"],
        cwd: temp,
        env: {
          SOLDY_MCP_LIVE_UI: "1",
          SOLDY_API_KEY: "package-test",
          SOLDY_API_URL: "http://api.invalid",
        },
      }),
    );
    for (const [name, file] of [
      ["recast-showcases", "recast/gallery.html.tmpl"],
      ["generation-result", "results/generation.html.tmpl"],
      ["batch-results", "results/batch.html.tmpl"],
      ["voices", "audio/voices.html.tmpl"],
      ["materials", "materials/gallery.html.tmpl"],
    ]) {
      const uri = `ui://soldy/${name}.html`;
      const first = (await liveClient.readResource({ uri })).contents[0];
      assert.ok("text" in first);
      appendFileSync(
        join(installed, "web/src", file),
        "\n<!-- live-view-edit -->",
      );
      const updated = (await liveClient.readResource({ uri })).contents[0];
      const stable = (await client.readResource({ uri })).contents[0];
      assert.ok(
        "text" in updated && updated.text.includes("<!-- live-view-edit -->"),
      );
      assert.ok("text" in stable && stable.text === first.text);
    }
  } finally {
    await liveClient.close();
  }
  // Reproduce lazy reads still performed by already-running pre-rename servers.
  for (const name of ["recast/draft.html.tmpl", "recast/draft.js"]) {
    assert.ok(readFileSync(join(installed, "web/src", name), "utf8"));
  }
  console.log("Packaged CLI and UI resources passed.");
} finally {
  try {
    await client.close();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
