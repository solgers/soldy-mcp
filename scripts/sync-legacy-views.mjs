import { readFileSync, rmSync, writeFileSync } from "node:fs";

// Migration-only files for processes launched before draft -> studio was renamed.
// Generated, never separately maintained. Keep until those connections are retired.
const views = new URL("../web/src/", import.meta.url);
// A previous build may have left generated Marketing cards in the package.
for (const suffix of ["html.tmpl", "css", "js"])
  rmSync(new URL(`marketing/draft.${suffix}`, views), { force: true });

const write = (name, text) => writeFileSync(new URL(name, views), text);
write(
  "recast/draft.html.tmpl",
  readFileSync(new URL("recast/studio.html.tmpl", views), "utf8"),
);
write(
  "recast/draft.js",
  readFileSync(new URL("recast/studio.js", views), "utf8"),
);
