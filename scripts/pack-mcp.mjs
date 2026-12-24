// Ship a small stdio entry package pinned to the CLI that owns the server.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = new URL("../", import.meta.url);
const cli = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const output = resolve(process.argv[2]);
const dir = mkdtempSync(join(tmpdir(), "soldy-stdio-"));
const bin = {
  mcp: "index.js",
  "soldy-mcp": "index.js",
  "soldy-recast-mcp": "recast-product.js",
  "soldy-recast-connect": "recast-legacy-setup.js",
  "soldy-recast-internal-mcp": "recast-legacy-stdio.js",
};
try {
  const manifest = {
    name: "@soldy_ai/mcp",
    version: cli.version,
    description:
      "Soldy MCP for Claude, Cursor, Codex and Gemini CLI. Create ecommerce video ads from product photos and references. Included in @soldy_ai/cli.",
    keywords: [
      "mcp",
      "mcp-server",
      "model-context-protocol",
      "claude",
      "claude-code",
      "gemini-cli",
      "cursor",
      "codex",
      "ecommerce",
      "video-ads",
      "ugc",
      "image-to-video",
      "seedance",
      "kling",
    ],
    homepage: cli.homepage,
    repository: cli.repository,
    engines: cli.engines,
    publishConfig: cli.publishConfig,
    type: "module",
    bin: Object.fromEntries(
      Object.keys(bin).map((name) => [name, `${name}.js`]),
    ),
    dependencies: { [cli.name]: cli.version },
  };
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
  copyFileSync(new URL("npm-mcp/README.md", root), join(dir, "README.md"));
  for (const [name, entry] of Object.entries(bin)) {
    writeFileSync(
      join(dir, `${name}.js`),
      `#!/usr/bin/env node\nimport "${cli.name}/dist/${entry}";\n`,
      { mode: 0o755 },
    );
  }
  execFileSync("bun", ["pm", "pack", "--destination", output], {
    cwd: dir,
    stdio: "inherit",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
