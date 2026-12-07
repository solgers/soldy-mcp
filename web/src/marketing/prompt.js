// Keep the website's wire token on each atomic chip; its label is display-only.
function createMarketingPrompt(editor, field) {
  function serialize(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.dataset?.token) return node.dataset.token;
    if (node.nodeName === "BR")
      return node === editor.lastChild && editor.childNodes.length === 1
        ? ""
        : "\n";
    return Array.from(
      node.childNodes,
      (child, index) =>
        (index && child.nodeName === "DIV" ? "\n" : "") + serialize(child),
    ).join("");
  }
  editor.addEventListener("input", () => {
    field.value = serialize(editor);
    field.setCustomValidity(
      field.value.length > field.maxLength ? "Shorten the ad prompt." : "",
    );
  });
  editor.addEventListener("paste", (event) => {
    event.preventDefault();
    document.execCommand(
      "insertText",
      false,
      event.clipboardData?.getData("text/plain") || "",
    );
  });
  function basename(url) {
    try {
      return decodeURIComponent(new URL(url).pathname.split("/").pop());
    } catch {
      return "";
    }
  }
  function makeChip(asset, token) {
    const chip = StudioUI.el("span", "prompt-mention");
    chip.dataset.token = token;
    chip.contentEditable = "false";
    if (StudioUI.safe(asset.image)) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = asset.image;
      chip.append(img);
    }
    chip.append("@" + asset.label);
    return chip;
  }
  let choices = [];
  const picker = createMaterialMentionPicker(
    editor,
    document.getElementById("marketing-mentions"),
    () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount || !selection.isCollapsed) return null;
      const caret = selection.getRangeAt(0);
      const node = caret.startContainer;
      if (
        node.nodeType !== Node.TEXT_NODE ||
        !editor.contains(node) ||
        node.parentElement.closest("[data-token]")
      )
        return null;
      const match = node.data
        .slice(0, caret.startOffset)
        .match(/[@＠]([^\s@＠]*)$/);
      if (!match) return null;
      return {
        query: match[1],
        options: choices,
        insert(asset) {
          const token = "@material:[" + asset.key + "]";
          if (
            field.value.length - match[0].length + token.length + 1 >
            field.maxLength
          )
            return;
          const range = caret.cloneRange();
          range.setStart(node, caret.startOffset - match[0].length);
          range.deleteContents();
          const space = document.createTextNode(" ");
          range.insertNode(space);
          range.insertNode(makeChip(asset, token));
          range.setStartAfter(space);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          editor.focus({ preventScroll: true });
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        },
      };
    },
    "Add a product or avatar to mention it.",
  );
  return function render(state) {
    picker.close();
    choices = [];
    const keys = new Map();
    for (const [label, assets] of [
      ["Product", state.products],
      ["Avatar", state.presenters],
    ]) {
      for (const asset of assets || []) {
        for (const url of [asset.url, ...(asset.additional_urls || [])]) {
          if (!StudioUI.safe(url)) continue;
          const image = url === asset.url ? asset.thumbnail_url || url : url;
          const key = basename(url) || asset.id;
          if (key)
            choices.push({
              label,
              reference_key: label,
              name: asset.name,
              url,
              image,
              thumbnail_url: image,
              key,
            });
          for (const key of [
            basename(url),
            ...(url === asset.url ? [asset.id, label, asset.name] : []),
          ]) {
            if (key && !keys.has(key)) keys.set(key, { label, image });
          }
        }
      }
    }
    const nodes = [];
    let from = 0;
    for (const match of field.value.matchAll(/@material:\[([^\]\n]+)\]/g)) {
      const asset = keys.get(match[1]) || keys.get(basename(match[1]));
      if (!asset) continue;
      nodes.push(field.value.slice(from, match.index));
      const chip = makeChip(asset, match[0]);
      nodes.push(chip);
      from = match.index + match[0].length;
    }
    nodes.push(field.value.slice(from));
    editor.replaceChildren(...nodes.filter(Boolean));
  };
}
