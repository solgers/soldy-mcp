import { existsSync, readFileSync } from "node:fs";
export const names = [
  "use-blender",
  "model-3d",
  "destruction-studio",
  "exploded-view",
  "scene-builder",
  "cartoon-shaders",
];
export function readSource() {
  return Object.fromEntries(
    names.map((name) => [
      name,
      readFileSync(
        new URL(`../skills/${name}/SKILL.md`, import.meta.url),
        "utf8",
      ).replaceAll("load_skill", "blender_get_skill"),
    ]),
  );
}
export function offlineGuide() {
  const file = new URL("./offline.json", import.meta.url);
  const docs = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : existsSync(new URL("./pack.mjs", import.meta.url))
      ? readSource()
      : {};
  for (const name of names)
    if (!docs[name]?.includes(`name: ${name}`))
      throw Error("Invalid offline guide");
  return docs;
}
