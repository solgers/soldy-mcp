import { readFileSync } from "node:fs";

export const mediaOrigins = [
  "https://storage.googleapis.com",
  "https://cdn-external.soldy.ai",
  "https://cdn-external-test.soldy.ai",
];

export function renderDownloadScript() {
  return renderView(readView("shared/download.js.tmpl"), {
    mediaOrigins: JSON.stringify(mediaOrigins),
  });
}

/** Actions shared by Studio widgets and Agent workflows. */
export const appAndModel = {
  ui: { visibility: ["app", "model"] },
  "openai/widgetAccessible": true,
};

export const creationResultTemplate = {
  ...appAndModel,
  ui: { ...appAndModel.ui, resourceUri: "ui://soldy/batch-results.html" },
  "openai/outputTemplate": "ui://soldy/batch-results.html",
};

export function readView(path: string): string {
  return readFileSync(
    new URL(`../../web/src/${path}`, import.meta.url),
    "utf8",
  ).trimEnd();
}

/** Installed clients keep the HTML that matches their running tool handlers. */
export function createViewReader(render: () => string): () => string {
  if (process.env.SOLDY_MCP_LIVE_UI === "1") return render;
  const snapshot = render();
  return () => snapshot;
}

export function renderView(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/{{(\w+)}}/g, (_, key: string) => {
    if (!Object.hasOwn(values, key))
      throw new Error(`Missing UI template value: ${key}`);
    return values[key];
  });
}
