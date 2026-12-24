import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const tarball = resolve(process.argv[2]);
const mcpTarball = resolve(process.argv[3]);
const dir = mkdtempSync(join(tmpdir(), "soldy-packed-"));
const fixtureKey = "sk_local_test_fixture";
const env = {
  PATH: process.env.PATH,
  HOME: dir,
  CODEX_HOME: join(dir, "codex"),
  CLAUDE_CONFIG_DIR: join(dir, "claude"),
  SOLDY_API_KEY: fixtureKey,
  npm_config_cache: join(dir, "npm-cache"),
};
function run(command, args, extra = {}) {
  return execFileSync(command, args, {
    cwd: dir,
    env: { ...env, ...extra },
    stdio: "pipe",
    encoding: "utf8",
    timeout: 60000,
  });
}
async function probe(command, args, settings, scope) {
  const client = new Client({ name: "packed-smoke", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command,
        args,
        cwd: dir,
        env: { ...env, ...settings },
      }),
    );
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    assert.ok(!names.includes("list_candidates"));
    if (scope === "recast") {
      assert.deepEqual(names.sort(), [
        "create_recast_task",
        "get_recast_task",
        "get_template",
        "list_templates",
      ]);
    } else {
      assert.ok(names.includes("get_avatars"));
      return { version: client.getServerVersion().version, names };
    }
  } finally {
    await client.close();
  }
}
try {
  mkdirSync(env.CODEX_HOME);
  mkdirSync(env.CLAUDE_CONFIG_DIR);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: {
        "@soldy_ai/cli": `file:${tarball}`,
        "@soldy_ai/mcp": `file:${mcpTarball}`,
      },
      overrides: { "@soldy_ai/cli": `file:${tarball}` },
    }),
  );
  execFileSync("bun", ["install"], {
    cwd: dir,
    stdio: "inherit",
    timeout: 120000,
  });
  const server = await probe(
    "npx",
    ["-y", "@soldy_ai/cli", "mcp"],
    {},
    "customer",
  );
  const manifest = (name) =>
    JSON.parse(
      readFileSync(
        join(dir, "node_modules/@soldy_ai", name, "package.json"),
        "utf8",
      ),
    );
  const cli = manifest("cli");
  const mcp = manifest("mcp");
  assert.equal(mcp.name, "@soldy_ai/mcp");
  assert.equal(mcp.version, cli.version);
  assert.equal(mcp.dependencies[cli.name], cli.version);
  assert.equal(server.version, cli.version);
  assert.deepEqual(
    await probe("npx", ["-y", "@soldy_ai/mcp"], {}, "customer"),
    server,
  );
  console.log("Both customer npx entry points passed");
  const bin = (name) => join(dir, "node_modules", ".bin", name);
  assert.deepEqual(await probe(bin("soldy-mcp"), [], {}, "customer"), server);
  await probe(bin("soldy-recast-mcp"), [], {}, "recast");
  assert.match(run(bin("soldy"), ["--help"]), /soldy auth login/);
  const excluded =
    /(^|\/)recast-(admin|internal|connect)\.|soldy-recast-admin\/|recast-admin-origin/;
  for (const pkg of ["cli", "mcp"]) {
    const folder = join(dir, "node_modules/@soldy_ai", pkg);
    for (const path of readdirSync(folder, { recursive: true })) {
      assert.doesNotMatch(path, excluded);
      const file = join(folder, path);
      if (statSync(file).isFile()) {
        assert.doesNotMatch(
          readFileSync(file, "utf8"),
          /sync_showcases|start_edited_evaluation|publish_evaluation_result|admin\/recast-mcp|SOLDY_ADMIN_TOKEN/,
        );
      }
    }
  }
  console.log("Public packages exclude the private server and workflow");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
