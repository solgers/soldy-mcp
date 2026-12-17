// Shared with studio.js in the assembled resource.
// biome-ignore lint/correctness/noUnusedVariables: called by the assembled Studio controller
function createMarketingPresets({ navigate, canCall, status, openLink, tool }) {
  const byId = (id) => document.getElementById(id),
    grid = byId("preset-grid");
  let drafts = new Map();
  let current,
    busy = false;
  async function perform(action) {
    if (busy) return;
    busy = true;
    grid.querySelectorAll("button").forEach((button) => {
      button.disabled = true;
    });
    status.textContent = "Opening…";
    try {
      await action();
      status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      grid.querySelectorAll("button").forEach((button) => {
        button.disabled = false;
      });
    }
  }
  async function select(preset) {
    if (!canCall()) {
      status.textContent = "Select this template in the chat: " + preset.name;
      return;
    }
    await perform(async () => {
      const durationPolicy = current.duration_policy || "adjust";
      const requiredDuration = current.configuration.settings?.duration;
      const { minSeconds, maxSeconds } = preset.duration_range;
      if (
        durationPolicy === "required" &&
        !current.configuration.hook &&
        requiredDuration !== undefined &&
        (requiredDuration < minSeconds || requiredDuration > maxSeconds)
      )
        throw Error(
          `You requested ${requiredDuration} s; ${preset.name} supports ${minSeconds}–${maxSeconds} s. Choose another template or change the duration in chat.`,
        );
      const ready = drafts.get(preset.marketing_template_id);
      if (ready?.error) throw Error(ready.error);
      await navigate(
        "open_marketing_studio",
        {
          ...current.configuration,
          marketing_template_id: preset.marketing_template_id,
          duration_policy: durationPolicy,
        },
        ready && { ...ready, view_id: crypto.randomUUID() },
      );
    });
  }
  function remember(data) {
    for (const [id, draft] of Object.entries(data.drafts || {})) {
      if (draft)
        drafts.set(id, {
          ...draft,
          models: data.models,
          available_presenters: current.configuration.available_presenters,
        });
    }
  }
  let catalog;
  const pages = new Map();
  const browser = createMarketingTemplateBrowser({
    section: byId("presets"),
    grid,
    tabs: [
      ["all", "All"],
      ["ugc", "UGC"],
      ["commercial", "Commercial"],
    ],
    select,
    examples: (preset) => preset.showcases || [preset],
    canFill: canCall,
    describe: (preset) => ({
      id: preset.marketing_template_id,
      name: preset.name,
      label:
        preset.category === "ugc"
          ? "UGC"
          : preset.category === "commercial"
            ? "Commercial"
            : "",
      poster: preset.poster_url,
      preview: preset.preview_url,
    }),
    async fetchPage(tab, page) {
      if (!canCall())
        throw Error("Use “View more” to browse the full catalog.");
      if (current.drafts) {
        const source = current;
        const key = `${tab}/${page}`;
        if (!pages.has(key))
          pages.set(
            key,
            tool("get_marketing_templates", {
              picker_page: {
                ...current.configuration,
                duration_policy: current.duration_policy,
                category: tab,
                page,
              },
            }),
          );
        const request = pages.get(key);
        let data;
        try {
          data = await request;
        } catch (error) {
          if (pages.get(key) === request) pages.delete(key);
          throw error;
        }
        if (current === source) remember(data);
        return { items: data.templates, page, more: data.has_next };
      }
      catalog ??= tool("get_marketing_templates", {});
      const request = catalog;
      let response;
      try {
        response = await request;
      } catch (error) {
        if (request === catalog) catalog = undefined;
        throw error;
      }
      const groups = new Map();
      for (const item of response.items) {
        if (!groups.has(item.template_key))
          groups.set(item.template_key, { ...item, showcases: [] });
        groups.get(item.template_key).showcases.push(item);
      }
      const rows = [...groups.values()].filter(
        (item) => tab === "all" || item.category?.toLowerCase() === tab,
      );
      // Match the first page already rendered by older hosts so no group is skipped.
      const pageSize = current.templates.length || rows.length;
      const end = page * pageSize;
      return {
        items: rows.slice(end - pageSize, end),
        page,
        more: end < rows.length,
      };
    },
  });
  let owner;
  function reopen(
    entry,
    { selected_template_id, duration_policy, ...configuration },
  ) {
    if (!current || owner !== entry) return;
    // The mounted grid owns its category, pages and scroll position. Prepared
    // drafts, unlike thumbnails, are valid only for the inputs that built them.
    if (!Object.keys(configuration.settings || {}).length)
      delete configuration.settings;
    const policy = duration_policy || "adjust";
    const sameInputs =
      policy === current.duration_policy &&
      Object.keys({ ...configuration, ...current.configuration }).every(
        (key) =>
          JSON.stringify(configuration[key]) ===
          JSON.stringify(current.configuration[key]),
      );
    if (!sameInputs) {
      drafts.clear();
      pages.clear();
    }
    current = {
      ...current,
      view_id: crypto.randomUUID(),
      selected_template_id,
      duration_policy: policy,
      configuration,
      drafts: sameInputs ? current.drafts : {},
    };
    return current;
  }
  function render(next, entry) {
    if (current === next && owner === entry) {
      browser.fillViewport();
      return;
    }
    owner = entry;
    catalog = undefined;
    current = next;
    drafts = new Map();
    pages.clear();
    pages.set(`all/${next.page}`, Promise.resolve(next));
    remember(next);
    browser.start("all", {
      items: next.templates,
      page: next.page,
      more: next.has_next,
    });
    const more = byId("preset-more");
    more.hidden = !StudioUI.safe(next.studio_url);
    if (!more.hidden) more.href = next.studio_url;
  }
  byId("preset-more").onclick = (event) =>
    openLink(event, event.currentTarget.href);
  return {
    render,
    reopen,
    pause: browser.pause,
    fillViewport: browser.fillViewport,
  };
}
