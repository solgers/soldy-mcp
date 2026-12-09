(() => {
  const gallery = document.getElementById("gallery");
  const galleryStatus = document.getElementById("gallery-status");
  let received = false;
  let entryKey;
  const more = document.querySelector(".view-more");
  let hostOpensLinks = false;
  const status = document.getElementById("status");
  const pending = new Map();
  let sequence = 0;
  let hostOrigin;
  let canSyncContext = false;
  let canMessage = false;
  let hostCallsTools = false;
  let studioCapabilities = {};
  const canCall = () => Boolean(hostCallsTools || window.openai?.callTool);
  async function callTool(name, args) {
    const response = hostCallsTools
      ? await request("tools/call", { name, arguments: args })
      : await window.openai.callTool(name, args);
    if (response.isError)
      throw Error(
        response.content?.find((x) => x.type === "text")?.text ||
          "Tool call failed",
      );
    return (
      response.structuredContent ||
      JSON.parse(response.content.find((x) => x.type === "text").text)
    );
  }
  function notify(method, params) {
    window.parent.postMessage(
      { jsonrpc: "2.0", method, params },
      hostOrigin && hostOrigin !== "null" ? hostOrigin : "*",
    );
  }
  function request(method, params) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("The host did not respond."));
      }, 60000);
      pending.set(id, { resolve, reject, timeout });
      window.parent.postMessage(
        { jsonrpc: "2.0", id, method, params },
        hostOrigin && hostOrigin !== "null" ? hostOrigin : "*",
      );
    });
  }
  const openDraft = createRecastEditor(
    async (configuration, selected, extra) => {
      if (typeof window.openai?.setWidgetState === "function") {
        await window.openai.setWidgetState({
          ...window.openai.widgetState,
          soldyRecastConfiguration: configuration,
        });
      }
      if (!canSyncContext)
        return typeof window.openai?.setWidgetState === "function";
      const result = await request("ui/update-model-context", {
        structuredContent: {
          studio: "recast",
          configuration,
          ...extra,
          reference: selected.reference,
          template_name: selected.name,
        },
      });
      if (result?.isError)
        throw new Error("Configuration synchronization failed.");
      return true;
    },
    callTool,
    StudioUI.taskFollowUp(request, () => canMessage),
    () => ({
      ...studioCapabilities,
      can_generate: studioCapabilities.can_generate && canCall(),
      can_upload: studioCapabilities.can_upload && canCall(),
      can_browse_materials:
        studioCapabilities.can_browse_materials && canCall(),
    }),
  );
  const browser = createTemplateBrowser({
    section: document.getElementById("picker"),
    grid: gallery,
    showCaptions: false,
    tabs: [
      ["explore", "Explore"],
      ["trending", "Trending"],
    ],
    select(item, trigger) {
      if (!item.recipe) {
        showGalleryMessage("This showcase is available for preview only.");
        return;
      }
      openDraft(item, trigger);
    },
    canFill: () => Boolean(studioCapabilities.catalog_type) && canCall(),
    describe: (item) => ({
      id: item.template_id,
      name: item.name,
      label: "Recast",
      poster: item.poster || item.referencePoster,
      preview: item.video,
    }),
    async fetchPage(tab, page) {
      if (!canCall())
        throw Error("Use “View more” to browse the full catalog.");
      const result = await callTool("get_recast_showcase_page", {
        catalog_type: tab === "trending" ? "trending" : "explore",
        ...(tab.startsWith("category:")
          ? { source_category: tab.slice(9) }
          : {}),
        page,
      });
      return {
        items: result.showcases,
        page,
        more: page < result.page.total_page,
      };
    },
  });
  function renderShowcases(result) {
    if (result?.mode === "draft" && result.original?.template_id) {
      studioCapabilities = result;
      received = true;
      const key = JSON.stringify(result.original);
      if (entryKey === key) return;
      entryKey = key;
      openDraft(result.original);
      document.getElementById("back").hidden = true;
      return;
    }
    // Only the opening tool owns the view. Scroll responses are consumed by fetchPage.
    if (!result?.studioUrl || !Array.isArray(result.showcases)) return;
    studioCapabilities = result;
    received = true;
    const key = JSON.stringify([
      result.catalog_type,
      result.showcases.map((row) => row.template_id),
    ]);
    if (entryKey === key) return;
    entryKey = key;
    document.getElementById("picker").hidden = false;
    browser.setTabs([
      ["explore", "Explore"],
      ...(result.categories || []).map((name) => ["category:" + name, name]),
      ["trending", "Trending"],
    ]);
    browser.start(result.catalog_type || "explore", {
      items: result.showcases,
      page: result.page.page_index,
      more: result.page.page_index < result.page.total_page,
    });
  }
  function showGalleryMessage(message) {
    if (document.getElementById("picker").hidden) status.textContent = message;
    else galleryStatus.textContent = message;
  }
  more.addEventListener("click", async (event) => {
    if (!hostOpensLinks && typeof window.openai?.openExternal !== "function")
      return;
    event.preventDefault();
    try {
      if (hostOpensLinks) {
        const result = await request("ui/open-link", { url: more.href });
        if (result?.isError) throw new Error("The host declined the link.");
      } else {
        await window.openai.openExternal({ href: more.href });
      }
    } catch {
      status.textContent = "Could not open Recast Studio.";
    }
  });
  if (window.openai?.toolOutput) renderShowcases(window.openai.toolOutput);
  window.addEventListener("openai:set_globals", (event) =>
    renderShowcases(event.detail?.globals?.toolOutput),
  );
  window.addEventListener("message", (event) => {
    if (
      event.source !== window.parent ||
      (hostOrigin && event.origin !== hostOrigin)
    )
      return;
    const message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === "ui/resource-teardown" && message.id !== undefined) {
      canSyncContext = false;
      browser.pause();
      openDraft.dispose();
      document.querySelectorAll("video").forEach((video) => {
        video.pause();
      });
      for (const entry of pending.values()) {
        clearTimeout(entry.timeout);
        entry.reject(new Error("The component was closed."));
      }
      pending.clear();
      window.parent.postMessage(
        { jsonrpc: "2.0", id: message.id, result: {} },
        hostOrigin && hostOrigin !== "null" ? hostOrigin : "*",
      );
      return;
    }
    if (message.method === "ui/notifications/tool-result") {
      if (message.params?.isError)
        showGalleryMessage("Could not load Recast showcases.");
      else renderShowcases(message.params?.structuredContent);
    }
    const entry = pending.get(message.id);
    if (entry) {
      pending.delete(message.id);
      clearTimeout(entry.timeout);
      if (message.error) {
        entry.reject(
          Object.assign(new Error(message.error.message), {
            code: message.error.code,
          }),
        );
      } else {
        hostOrigin = event.origin;
        entry.resolve(message.result);
      }
    }
    if (
      message.method === "ui/notifications/host-context-changed" &&
      message.params?.theme
    ) {
      document.documentElement.style.colorScheme = message.params.theme;
    }
  });
  request("ui/initialize", {
    appInfo: { name: "Soldy Recast", version: "0.1.0" },
    appCapabilities: {},
    protocolVersion: "2026-01-26",
  })
    .then((result) => {
      notify("ui/notifications/initialized", {});
      canSyncContext = Boolean(result?.hostCapabilities?.updateModelContext);
      canMessage = Boolean(result?.hostCapabilities?.message?.text);
      hostCallsTools = Boolean(result?.hostCapabilities?.serverTools);
      browser.fillViewport();
      if (studioCapabilities.mode === "draft") openDraft.refresh();
      hostOpensLinks = Boolean(result?.hostCapabilities?.openLinks);
      if (result?.hostContext?.theme)
        document.documentElement.style.colorScheme = result.hostContext.theme;
      new ResizeObserver(() =>
        notify("ui/notifications/size-changed", {
          height: document.documentElement.scrollHeight,
        }),
      ).observe(document.body);
    })
    .catch(() => {
      if (!received && !window.openai?.toolOutput)
        showGalleryMessage("Could not connect to the client.");
    });
})();
