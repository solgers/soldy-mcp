import { readFileSync, writeFileSync } from "node:fs";
import { renderMarketingStudio } from "../dist/tools/marketing/view.js";

// Migration-only files for processes launched before draft -> studio was renamed.
// Generated, never separately maintained. Keep until those connections are retired.
const views = new URL("../web/src/", import.meta.url);
const write = (name, text) => writeFileSync(new URL(name, views), text);
write("marketing/draft.html.tmpl", renderMarketingStudio());
write("marketing/draft.css", "/* Compatibility HTML includes its styles. */\n");
write("marketing/draft.js", "/* Compatibility HTML includes its scripts. */\n");
write(
  "recast/draft.html.tmpl",
  readFileSync(new URL("recast/studio.html.tmpl", views), "utf8"),
);
write(
  "recast/draft.js",
  readFileSync(new URL("recast/studio.js", views), "utf8"),
);
