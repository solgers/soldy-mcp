import {
  readView,
  renderDownloadScript,
  renderView,
} from "../../ui/resources.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function renderShowcaseGallery(studioUrl: string): string {
  return renderView(readView("recast/gallery.html.tmpl"), {
    styles: `${readView("recast/gallery.css")}\n${readView("shared/studio.css")}\n${readView("shared/download.css")}`,
    materialDialog: readView("shared/material-dialog.html.tmpl"),
    sharedScript: `${renderDownloadScript()}\n${readView("shared/studio.js")}`,
    script: readView("recast/gallery.js"),
    editor: readView("recast/studio.html.tmpl"),
    editorScript: readView("recast/studio.js"),
    studioUrl: escapeHtml(studioUrl),
  });
}
