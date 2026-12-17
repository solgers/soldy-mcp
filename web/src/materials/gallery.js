(() => {
  const byId = (id) => document.getElementById(id);
  const grid = byId("grid"),
    gallery = byId("gallery"),
    notice = byId("notice"),
    search = byId("search");
  const more = byId("more"),
    retry = byId("retry"),
    confirm = byId("confirm"),
    feedback = byId("feedback"),
    copy = byId("copy");
  const tabs = Array.from(document.querySelectorAll("[data-source]"));
  const selected = new Map();
  const tiles = new Map();
  let workspace,
    page,
    retryPage,
    timer,
    source = "uploads",
    element = "products";
  let requestId = 0,
    sending = false,
    saved = false,
    expired = false;
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function loading() {
    tiles.clear();
    gallery.scrollTop = 0;
    grid.replaceChildren(
      ...Array.from({ length: 8 }, () => node("span", "frame")),
    );
    grid.setAttribute("aria-busy", "true");
  }
  function delivery() {
    if (host.capabilities().updateModelContext || window.openai?.setWidgetState)
      return "Use selection";
    if (host.capabilities().message?.text || window.openai?.sendFollowUpMessage)
      return "Send to chat";
    return "Copy references";
  }
  function controls() {
    const canBrowse = host.canCall() && !!workspace && !expired;
    for (const tab of tabs) {
      const value = tab.dataset.source;
      tab.disabled = !canBrowse;
      tab.setAttribute(
        "aria-pressed",
        String(
          value === source || (value === "elements" && source === element),
        ),
      );
    }
    byId("categories").hidden = source !== element;
    search.disabled = !canBrowse;
    search.placeholder =
      source === "generations" ? "Search loaded images" : "Search or @name";
    more.hidden = !canBrowse || !page?.has_more || !retry.hidden;
    confirm.disabled = expired || !selected.size || sending || saved;
    confirm.textContent = sending ? "Sharing…" : saved ? "Shared" : delivery();
    for (const [key, tile] of tiles) {
      const order = Array.from(selected.keys()).indexOf(key);
      tile.disabled = sending;
      tile.setAttribute("aria-pressed", String(order >= 0));
      const badge = tile.querySelector(".order");
      badge.hidden = order < 0;
      badge.textContent = String(order + 1);
    }
  }
  function updateSelection() {
    saved = false;
    feedback.textContent = "";
    copy.hidden = true;
    copy.value = "";
    byId("selection").replaceChildren(
      ...Array.from(selected.values(), (item) => {
        const chip = node("button", "chip", `@${item.name}  ×`);
        chip.title = item.token;
        chip.setAttribute("aria-label", `Remove ${item.name}`);
        chip.onclick = () => {
          if (sending) return;
          selected.delete(item.token);
          updateSelection();
          tiles.get(item.token)?.focus();
        };
        return chip;
      }),
    );
    controls();
  }
  function addTile(item) {
    if (tiles.has(item.token)) return;
    const tile = node("button", "tile");
    tile.title = `${item.name} · ${item.reference.reference_key}`;
    const frame = node("span", "frame");
    const img = new Image();
    img.alt = "";
    img.loading = tiles.size < 8 ? "eager" : "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.onload = () => img.classList.add("ready");
    img.onerror = () => img.replaceWith(document.createTextNode("No preview"));
    img.src = item.thumbnail_url || item.reference.url;
    frame.append(img, node("span", "order"));
    const views = item.reference.product_urls?.length;
    if (views) frame.append(node("span", "badge", `${views + 1} views`));
    tile.append(frame, node("span", "caption", item.name));
    tile.onclick = () => {
      if (selected.has(item.token)) selected.delete(item.token);
      else selected.set(item.token, item);
      updateSelection();
    };
    tiles.set(item.token, tile);
    grid.append(tile);
  }
  function accept(value, append) {
    if (value.workspace_id !== workspace) {
      expired = true;
      selected.clear();
      updateSelection();
      grid.replaceChildren();
      notice.textContent = "Workspace changed. Reopen Materials to continue.";
      return;
    }
    if (!append) {
      grid.replaceChildren();
      tiles.clear();
      gallery.scrollTop = 0;
    }
    page = value;
    for (const item of value.items) addTile(item);
    if (source === "generations") {
      filterHistory();
      return;
    }
    notice.textContent = !tiles.size
      ? value.has_more
        ? "No matching images on this page."
        : "No matching images."
      : value.name_match === "ambiguous"
        ? "Several items have this name. Choose the one you want."
        : "";
  }
  // History search is page-local in the API. Keep matches on previously
  // loaded pages visible as the user types and appends more results.
  function filterHistory() {
    const query = search.value
      .trim()
      .replace(/^[@\uFF20]/, "")
      .toLowerCase();
    let visible = 0;
    for (const tile of tiles.values()) {
      tile.hidden = !tile.title.toLowerCase().includes(query);
      if (!tile.hidden) visible++;
    }
    notice.textContent = visible
      ? ""
      : "No matching images in the loaded results.";
  }
  async function load(append = false) {
    clearTimeout(timer);
    const id = ++requestId;
    const args = {
      source,
      search: source === "generations" ? "" : search.value.trim(),
      page: append ? page.page + 1 : 1,
      include_references: true,
    };
    if (append && page.next_cursor) args.cursor = page.next_cursor;
    retry.hidden = true;
    more.hidden = true;
    grid.setAttribute("aria-busy", "true");
    if (!append) loading();
    notice.textContent = append ? "Loading more…" : "";
    try {
      const value = await host.call("get_studio_materials", args);
      if (id !== requestId) return;
      accept(value, append);
    } catch {
      if (id !== requestId) return;
      if (!append) grid.replaceChildren();
      notice.textContent = "Could not load images.";
      retry.hidden = false;
      retryPage = append;
    } finally {
      if (id === requestId) {
        grid.setAttribute("aria-busy", "false");
        controls();
      }
    }
  }
  for (const tab of tabs) {
    tab.onclick = () => {
      const next =
        tab.dataset.source === "elements" ? element : tab.dataset.source;
      if (next === source) return;
      source = next;
      if (["products", "avatars"].includes(source)) element = source;
      page = undefined;
      controls();
      load();
    };
  }
  retry.onclick = () => load(retryPage);
  more.onclick = () => load(true);
  search.oninput = () => {
    if (source === "generations") {
      // The opening tool call may have supplied an already filtered page.
      if (page?.search) {
        page = undefined;
        load();
      } else if (page) filterHistory();
      return;
    }
    requestId++;
    clearTimeout(timer);
    const query = search.value
      .trim()
      .replace(/^[@\uFF20]/, "")
      .toLowerCase();
    for (const tile of tiles.values())
      tile.hidden = !tile.title.toLowerCase().includes(query);
    more.hidden = true;
    retry.hidden = true;
    timer = setTimeout(() => load(), 260);
  };
  confirm.onclick = async () => {
    if (confirm.disabled) return;
    const selection = {
      workspace_id: workspace,
      selected_materials: Array.from(
        selected.values(),
        ({ name, token, reference }) => ({ name, token, reference }),
      ),
    };
    const prompt = `Selected Soldy materials. These are references only, not approval to generate.\n${JSON.stringify(selection)}`;
    sending = true;
    controls();
    try {
      const caps = host.capabilities();
      let result;
      if (caps.updateModelContext)
        result = await host.request("ui/update-model-context", {
          structuredContent: selection,
        });
      else if (window.openai?.setWidgetState)
        await window.openai.setWidgetState({
          ...window.openai.widgetState,
          ...selection,
        });
      else if (caps.message?.text)
        result = await host.request("ui/message", {
          role: "user",
          content: [{ type: "text", text: prompt }],
        });
      else if (window.openai?.sendFollowUpMessage)
        await window.openai.sendFollowUpMessage({ prompt });
      else {
        await navigator.clipboard.writeText(prompt);
        feedback.textContent = "Copied. Paste the references into the chat.";
        return;
      }
      if (result?.isError) throw Error("Selection unavailable");
      saved = true;
      feedback.textContent = "Selection shared. Continue in the chat.";
    } catch {
      feedback.textContent = "Copy these references into the chat.";
      copy.hidden = false;
      copy.value = prompt;
      copy.select();
    } finally {
      sending = false;
      controls();
    }
  };
  loading();
  const host = connectSoldyCard({
    name: "Soldy materials",
    render(value) {
      if (
        value.mode !== "materials" ||
        !value.workspace_id ||
        !Array.isArray(value.items)
      )
        return;
      if (workspace && value.workspace_id === workspace) return;
      workspace ??= value.workspace_id;
      source = value.source;
      if (["products", "avatars"].includes(source)) element = source;
      search.value = value.search || "";
      accept(value, false);
      grid.setAttribute("aria-busy", "false");
      controls();
    },
    failure(message) {
      if (!workspace) grid.replaceChildren();
      notice.textContent = message;
    },
    ready: controls,
    dispose() {
      requestId++;
      clearTimeout(timer);
    },
  });
})();
