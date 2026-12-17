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
  // Keep only the latest query per source, scoped to this card. No references
  // or URLs are persisted across card instances or workspace changes.
  const views = new Map();
  const maxAge = 2 * 60 * 1000;
  let tiles = new Map();
  let workspace,
    page,
    retryPage,
    timer,
    source = "uploads",
    element = "products";
  let requestId = 0,
    sending = false,
    expired = false;
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function loading() {
    tiles = new Map();
    gallery.scrollTop = 0;
    grid.replaceChildren(
      ...Array.from({ length: 8 }, () => node("span", "frame")),
    );
    grid.setAttribute("aria-busy", "true");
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
    more.hidden =
      !canBrowse ||
      !page?.has_more ||
      !retry.hidden ||
      grid.getAttribute("aria-busy") === "true";
    confirm.disabled = expired || !selected.size || sending;
    confirm.textContent = sending ? "Adding…" : "Use in chat";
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
  function viewFor(query) {
    let view = views.get(source);
    if (
      !view ||
      view.query !== query ||
      (!view.pending && Date.now() - view.created > maxAge)
    ) {
      view = { query, created: Date.now(), tiles: new Map(), scrollTop: 0 };
      views.set(source, view);
    }
    return view;
  }
  function expire() {
    expired = true;
    requestId++;
    clearTimeout(timer);
    views.clear();
    selected.clear();
    tiles.clear();
    page = undefined;
    retry.hidden = true;
    grid.replaceChildren();
    grid.setAttribute("aria-busy", "false");
    updateSelection();
    notice.textContent = "Workspace changed. Reopen Materials to continue.";
  }
  function accept(view) {
    const value = view.page;
    const restore = tiles !== view.tiles;
    if (restore) {
      tiles = view.tiles;
      grid.replaceChildren(...tiles.values());
    }
    page = value;
    for (const item of value.items) addTile(item);
    for (const tile of tiles.values()) tile.hidden = false;
    if (restore) gallery.scrollTop = view.scrollTop;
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
  // A returning tab joins the same request. Only the latest load may paint,
  // but a completed background fetch is still useful when its tab reopens.
  function fetchPage(view, append) {
    if (view.pending) return view.pending;
    const args = {
      source,
      search: view.query,
      page: append ? view.page.page + 1 : 1,
      include_references: true,
    };
    if (append && view.page.next_cursor) args.cursor = view.page.next_cursor;
    view.pending = host
      .call("get_studio_materials", args)
      .then((value) => {
        if (expired) return;
        if (value.workspace_id !== workspace) return expire();
        if (value.source !== args.source || !Array.isArray(value.items))
          throw Error("Unexpected material page");
        view.page = append
          ? { ...value, items: view.page.items.concat(value.items) }
          : value;
      })
      .finally(() => {
        view.pending = undefined;
      });
    return view.pending;
  }
  async function load(append = false) {
    clearTimeout(timer);
    const id = ++requestId;
    const query = source === "generations" ? "" : search.value.trim();
    const view = append ? views.get(source) : viewFor(query);
    retry.hidden = true;
    more.hidden = true;
    try {
      if (!append && view.page) {
        accept(view);
        if (!view.pending) return;
      }
      grid.setAttribute("aria-busy", "true");
      if (!view.page) loading();
      notice.textContent = view.page ? "Loading more…" : "";
      await fetchPage(view, append);
      if (id !== requestId) return;
      accept(view);
    } catch {
      if (id !== requestId) return;
      if (!view.page) grid.replaceChildren();
      notice.textContent = "Could not load images.";
      retry.hidden = false;
      retryPage = !!view.page;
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
      const current = views.get(source);
      if (current?.tiles === tiles) current.scrollTop = gallery.scrollTop;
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
    const prompt =
      selected.size === 1
        ? "Use the attached image as a reference\n\nPrompt: "
        : "Use the attached images as references\n\nPrompt: ";
    sending = true;
    feedback.textContent = "";
    copy.hidden = true;
    controls();
    try {
      const message = await addChatReference(
        host.capabilities(),
        host.request,
        selection,
        prompt,
      );
      if (!expired) feedback.textContent = message;
    } catch {
      if (expired) return;
      feedback.textContent = "Copy these references into the chat.";
      copy.hidden = false;
      copy.value = `${JSON.stringify(selection)}\n\n${prompt}`;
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
      if (workspace) {
        if (value.workspace_id !== workspace) expire();
        return;
      }
      workspace = value.workspace_id;
      source = value.source;
      if (["products", "avatars"].includes(source)) element = source;
      search.value = value.search || "";
      const view = viewFor(value.search || "");
      view.page = value;
      accept(view);
      grid.setAttribute("aria-busy", "false");
      controls();
    },
    failure(message) {
      if (!workspace) grid.replaceChildren();
      notice.textContent = message;
    },
    ready: controls,
    dispose() {
      expired = true;
      views.clear();
      requestId++;
      clearTimeout(timer);
    },
  });
})();
