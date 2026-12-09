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
      args: [join(installed, manifest.bin["soldy-mcp"])],
      cwd: temp,
      env: {
        SOLDY_API_KEY: "package-test",
        SOLDY_API_URL: "http://api.invalid",
      },
    }),
  );
  for (const file of [
    "SKILL.md",
    "references/marketing.md",
    "references/recast.md",
    "references/hooks.md",
    "references/material.md",
    "references/quick.md",
  ]) {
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
  }
  const { resources } = await client.listResources();
  for (const name of [
    "recast-showcases",
    "generation-result",
    "marketing-studio",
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
    new Script(script);
  }
  // Edit the temporary installation, never the developer's working tree.
  const liveClient = new Client({ name: "live-view-test", version: "1" });
  try {
    await liveClient.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(installed, manifest.bin["soldy-mcp"])],
        cwd: temp,
        env: {
          SOLDY_MCP_LIVE_UI: "1",
          SOLDY_API_KEY: "package-test",
          SOLDY_API_URL: "http://api.invalid",
        },
      }),
    );
    for (const [name, file] of [
      ["marketing-studio", "marketing/studio.html.tmpl"],
      ["recast-showcases", "recast/gallery.html.tmpl"],
      ["generation-result", "results/generation.html.tmpl"],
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
  const legacyMarketing = readFileSync(
    join(installed, "web/src/marketing/draft.html.tmpl"),
    "utf8",
  );
  for (const name of [
    "marketing/draft.css",
    "marketing/draft.js",
    "recast/draft.html.tmpl",
    "recast/draft.js",
  ]) {
    assert.ok(readFileSync(join(installed, "web/src", name), "utf8"));
  }
  assert.ok(!legacyMarketing.includes("{{sharedScript}}"));
  const legacyScript = legacyMarketing.match(
    /<script>([\s\S]*?)<\/script>/,
  )?.[1];
  assert.ok(legacyScript);
  new Script(legacyScript);
  console.log("Packaged CLI and UI resources passed.");
} finally {
  try {
    await client.close();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
