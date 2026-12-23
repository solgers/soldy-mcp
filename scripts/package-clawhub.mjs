import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const json = (path) => JSON.parse(read(path).toString("utf8"));
const plugin = json("plugins/soldy/.codex-plugin/plugin.json");
const { name, version, repository } = plugin;
const { url } = json("plugins/soldy/mcp.json").mcpServers.soldy;
const description =
  "Create product ads, generate images, videos and audio, and remake authorized clips with Soldy. Requires a Soldy account. Generation uses credits.";
const icon = "./assets/icon.png";
const output = process.argv[2] ?? `Soldy-ClawHub-${version}.zip`;

const dir = mkdtempSync(join(tmpdir(), "soldy-clawhub-"));
const files = [];
function add(path, data) {
  const target = join(dir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  files.push(path);
}

function manifest(path, data) {
  add(path, `${JSON.stringify(data, null, 2)}\n`);
}

try {
  manifest(".codex-plugin/plugin.json", {
    ...plugin,
    description,
    mcpServers: "./.mcp.json",
    skills: "./skills/",
    interface: { ...plugin.interface, logo: icon, composerIcon: icon },
  });
  manifest(".mcp.json", {
    mcpServers: { soldy: { url, transport: "streamable-http", auth: "oauth" } },
  });
  manifest("package.json", {
    name,
    displayName: "Soldy",
    version,
    description,
    homepage: "https://soldy.ai/mcp",
    author: "Soldy",
    repository: { type: "git", url: `${repository}.git` },
  });
  manifest("openclaw.plugin.json", {
    id: name,
    name: "Soldy",
    version,
    description,
    categories: ["media"],
    recommendedPrompts: [
      "Which Soldy workspace is connected? Show two product ad templates without generating anything.",
      "Plan a vertical ad from my photo and estimate credits. Wait for my approval before generating.",
    ],
    configSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  });
  add("README.md", read("config-examples/clawhub/README.md"));
  add("assets/icon.png", read("plugins/soldy/assets/logo.png"));
  // Ship only the public guide, its references and the local review helper.
  const helper = "skills/soldy/scripts/patch-skill.mjs";
  add(helper, read(helper));
  // A standalone skill has neither the CLI's dist tree nor node_modules.
  add(
    "skills/soldy/scripts/skill-input.mjs",
    execFileSync(
      "bun",
      ["build", "server/tools/skill-input.ts", "--target=node", "--minify"],
      { cwd: root, maxBuffer: 4 * 1024 * 1024 },
    ),
  );
  const guide = read("skills/soldy/SKILL.md");
  add("skills/soldy/SKILL.md", guide);
  const references = new Set(
    Array.from(
      guide.toString("utf8").matchAll(/\((references\/[a-z0-9-]+\.md)\)/g),
      (match) => match[1],
    ),
  );
  if (!references.size) throw new Error("No public Soldy references found");
  // The local helper still needs its guide even though the entry no longer advertises it.
  references.add("references/convert-skill.md");
  for (const reference of references) {
    const path = `skills/soldy/${reference}`;
    add(path, read(path));
  }
  const archive = execFileSync("zip", ["-q", "-X", "-", ...files], {
    cwd: dir,
  });
  writeFileSync(output, archive, { flag: "wx" });
  console.log(output);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
