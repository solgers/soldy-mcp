import {
  readView,
  renderDownloadScript,
  renderView,
} from "../../ui/resources.js";

export const MARKETING_STUDIO_URI = "ui://soldy/marketing-studio.html";

export function renderMarketingStudio(traceNavigation = false): string {
  return renderView(readView("marketing/studio.html.tmpl"), {
    generateButton: readView("shared/generate-button.html.tmpl"),
    traceAttribute: traceNavigation ? " data-navigation-trace" : "",
    styles: `${readView("shared/studio.css")}\n${readView("marketing/presets.css")}\n${readView("shared/download.css")}`,
    presets: readView("marketing/presets.html.tmpl"),
    promptScript: readView("marketing/prompt.js"),
    presetsScript: readView("marketing/presets.js"),
    hookPresets: readView("marketing/hook-presets.html.tmpl"),
    hookPresetsScript: readView("marketing/hook-presets.js"),
    hookDialog: readView("marketing/hooks.html.tmpl"),
    hookScript: readView("marketing/hooks.js"),
    materialDialog: renderView(readView("shared/material-dialog.html.tmpl"), {
      originFilters: "",
      uploadInput: "",
      linkFooter: "",
    }),
    sharedScript: `${renderDownloadScript()}\n${readView("shared/template-browser.js")}\n${readView("shared/studio.js")}\n${readView("marketing/template-browser.js")}`,
    script: readView("marketing/studio.js"),
  });
}
