import {
  readView,
  renderDownloadScript,
  renderView,
} from "../../ui/resources.js";

export function renderMarketingStudio(traceNavigation = false): string {
  return renderView(readView("marketing/studio.html.tmpl"), {
    traceAttribute: traceNavigation ? " data-navigation-trace" : "",
    styles: `${readView("shared/studio.css")}\n${readView("marketing/presets.css")}\n${readView("shared/download.css")}`,
    presets: readView("marketing/presets.html.tmpl"),
    presetsScript: readView("marketing/presets.js"),
    hookPresets: readView("marketing/hook-presets.html.tmpl"),
    hookPresetsScript: readView("marketing/hook-presets.js"),
    hookDialog: readView("marketing/hooks.html.tmpl"),
    hookScript: readView("marketing/hooks.js"),
    materialDialog: readView("shared/material-dialog.html.tmpl"),
    sharedScript: `${renderDownloadScript()}\n${readView("shared/studio.js")}`,
    script: readView("marketing/studio.js"),
  });
}
