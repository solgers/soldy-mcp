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
    pending = null;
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
  let pending = null;
  let activeDraft;
  const keys = new Map();
  function lookup(raw) {
    const key = raw.trim();
    return keys.get(key) || keys.get(basename(key));
  }
  const materialToken = /@material:\[([^\]\n]+)\]/g;
  function mapPrompt(text, onMention) {
    const nodes = [];
    let from = 0;
    for (const match of text.matchAll(materialToken)) {
      nodes.push(
        text.slice(from, match.index),
        onMention(match[0], match[1].trim()),
      );
      from = match.index + match[0].length;
    }
    nodes.push(text.slice(from));
    return nodes.filter(Boolean);
  }
  function promptNodes(text) {
    return mapPrompt(text, (token, key) => {
      const asset = lookup(key);
      const chip = makeChip(asset || { label: "Image" }, token);
      if (!asset) chip.title = "Referenced image is not in the selected media";
      return chip;
    });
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
    if (activeDraft !== state) pending = null;
    activeDraft = state;
    picker.close();
    choices = [];
    keys.clear();
    for (const [label, assets] of [
      ["Product", state.products],
      ["Avatar", state.presenters],
    ]) {
      for (const asset of assets || []) {
        for (const [index, url] of [
          asset.url,
          ...(asset.additional_urls || []),
        ].entries()) {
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
              keys.set(alias, { label, image, url, index });
          }
        }
      }
    }
    editor.replaceChildren(...promptNodes(field.value));
  }
  function updateSlot(label, next) {
    // Keep an empty slot's position while the picker is open. Never serialize
    // removed references or restore them over a manual edit or a different draft.
    const parts =
      pending?.text === field.value
        ? pending.parts
        : mapPrompt(field.value, (token, key) => {
            const ref = lookup(key);
            const role = /^(Product|Avatar):/.exec(key)?.[1] || ref?.label;
            return role
              ? { label: role, index: ref?.index || 0, token }
              : token;
          });
    const urls = next?.url ? [next.url, ...(next.additional_urls || [])] : [];
    const mentions = parts.filter((part) => part.label === label);
    if (urls.length && !mentions.length) {
      const added = { label, index: 0, token: "" };
      parts.push(field.value ? " " : "", added);
      mentions.push(added);
    }
    for (const part of mentions) {
      const url = urls[Math.min(part.index, urls.length - 1)];
      part.token = url
        ? `@material:[${label}:${basename(url) || next.id || url}]`
        : "";
    }
    field.value = parts.map((part) => part.token ?? part).join("");
    pending = parts.some((part) => part.token === "")
      ? { text: field.value, parts }
      : null;
  }
  return { render, updateSlot };
}
