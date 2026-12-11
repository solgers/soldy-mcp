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
  });
  editor.addEventListener("paste", (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text.includes("@material:[")) {
      document.execCommand("insertText", false, text);
      return;
    }
    const fragment = document.createElement("div");
    fragment.append(...promptNodes(text));
    // Only insert markup built from text nodes and our own non-editable chips.
    document.execCommand("insertHTML", false, fragment.innerHTML);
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
  const keys = new Map();
  function lookup(raw) {
    const key = raw.trim();
    return keys.get(key) || keys.get(basename(key));
  }
  const materialToken = /@material:\[([^\]\n]+)\]/g;
  function promptNodes(text) {
    const nodes = [];
    let from = 0;
    for (const match of text.matchAll(materialToken)) {
      const asset = lookup(match[1]);
      const chip = makeChip(asset || { label: "Image" }, match[0]);
      if (!asset) chip.title = "Referenced image is not in the selected media";
      nodes.push(text.slice(from, match.index), chip);
      from = match.index + match[0].length;
    }
    nodes.push(text.slice(from));
    return nodes.filter(Boolean);
  }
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
          const token = `@material:[${asset.label}:${asset.key}]`;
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
  function render(state) {
    picker.close();
    choices = [];
    keys.clear();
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
          for (const alias of [
            `${label}:${key}`,
            `${label}:${url}`,
            key,
            ...(url === asset.url ? [asset.id, label, asset.name] : []),
          ]) {
            if (alias && !keys.has(alias))
              keys.set(alias, { label, image, url });
          }
        }
      }
    }
    editor.replaceChildren(...promptNodes(field.value));
  }
  function updateSlot(label, next) {
    const previous = choices.filter((item) => item.label === label);
    const urls = next ? [next.url, ...(next.additional_urls || [])] : [];
    let mentioned = false;
    field.value = field.value.replace(materialToken, (token, key) => {
      const ref = lookup(key);
      if (ref?.label !== label && !key.startsWith(label + ":")) return token;
      mentioned = true;
      if (!urls.length) return "";
      const index = previous.findIndex((item) => item.url === ref?.url);
      const url = urls[Math.max(0, Math.min(index, urls.length - 1))];
      if (url === ref?.url) return token;
      return "@material:[" + label + ":" + (basename(url) || next.id) + "]";
    });
    if (label === "Avatar" && next?.url && !mentioned) {
      const token =
        "@material:[Avatar:" +
        (basename(next.url) || next.id || next.url) +
        "]";
      field.value += (field.value ? " " : "") + token;
    }
  }
  return { render, updateSlot };
}
