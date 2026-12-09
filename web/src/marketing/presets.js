// Shared with studio.js in the assembled resource.
// biome-ignore lint/correctness/noUnusedVariables: called by the assembled Studio controller
function createMarketingPresets({ navigate, canCall, status, openLink, tool }) {
  const byId = (id) => document.getElementById(id),
    grid = byId("preset-grid");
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
      await navigate("open_marketing_studio", {
        ...current.configuration,
        marketing_template_id: preset.marketing_template_id,
        duration_policy: durationPolicy,
      });
    });
  }
  let catalog;
  const browser = createTemplateBrowser({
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
      return {
        items: rows.slice((page - 1) * 3, page * 3),
        page,
        more: page * 3 < rows.length,
      };
    },
  });
  function render(next) {
    catalog = undefined;
    current = next;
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
  return { render, pause: browser.pause, fillViewport: browser.fillViewport };
}
