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
    materialDialog: renderView(readView("shared/material-dialog.html.tmpl"), {
      originFilters: readView("recast/upload-origin.html.tmpl"),
      uploadInput:
        '<input type="file" id="material-file" accept="image/jpeg,image/png,image/webp" hidden>',
      linkFooter: readView("recast/material-link.html.tmpl"),
    }),
    sharedScript: `${renderDownloadScript()}\n${readView("shared/template-browser.js")}\n${readView("shared/studio.js")}`,
    script: readView("recast/gallery.js"),
    editor: renderView(readView("recast/studio.html.tmpl"), {
      generateButton: readView("shared/generate-button.html.tmpl"),
    }),
    editorScript: readView("recast/studio.js"),
    studioUrl: escapeHtml(studioUrl),
  });
}
