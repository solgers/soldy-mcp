import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import manifest from "./package.json" with { type: "json" };
import { readSource } from "./skills.mjs";

const target = resolve(process.argv[2] ?? ".");
const release = process.argv[3] === "--release";
if (process.argv.length > 4 || (process.argv[3] && !release))
  throw Error("Usage: node pack.mjs OUTPUT_DIRECTORY [--release]");
await mkdir(target, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), "soldy-blender-dist-"));
try {
  const metadata = { ...manifest };
  if (release) {
    delete metadata.private;
    metadata.publishConfig = {
      access: "public",
      registry: "https://registry.npmjs.org/",
    };
  }
  await writeFile(join(dir, "package.json"), JSON.stringify(metadata, null, 2));
  for (const name of manifest.files) {
    if (name === "offline.json") continue;
    await copyFile(new URL(`./${name}`, import.meta.url), join(dir, name));
  }
  await writeFile(
    join(dir, "offline.json"),
    JSON.stringify(await readSource()),
  );
  await copyFile(
    new URL("../README.md", import.meta.url),
    join(dir, "README.md"),
  );
  const options = { cwd: dir, stdio: "inherit" };
  execFileSync(
    "bun",
    ["install", "--frozen-lockfile", "--ignore-scripts"],
    options,
  );
  execFileSync(process.execPath, ["cli.mjs", "doctor"], options);
  execFileSync(
    "bun",
    ["pm", "pack", "--ignore-scripts", "--destination", target, "--quiet"],
    options,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
