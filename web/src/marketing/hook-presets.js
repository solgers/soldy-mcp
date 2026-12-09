// biome-ignore lint/correctness/noUnusedVariables: assembled with the Marketing controller
function createHookPresets({ navigate, canCall, status, openLink }) {
  const byId = (id) => document.getElementById(id),
    grid = byId("hook-presets-grid");
  let current,
    busy = false;
  function pause(except) {
    grid.querySelectorAll("video").forEach((video) => {
      if (video !== except) video.pause();
    });
  }
  async function perform(action) {
    if (busy) return;
    busy = true;
    byId("hook-presets").setAttribute("aria-busy", "true");
    status.textContent = "Opening Marketing Studio…";
    try {
      if (!canCall()) throw Error("Select a hook in the chat to continue.");
      await action();
      status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      byId("hook-presets").removeAttribute("aria-busy");
    }
  }
  function render(next) {
    pause();
    current = next;
    grid.replaceChildren();
    const tabs = byId("hook-presets-tabs");
    tabs.replaceChildren();
    for (const category of next.categories || []) {
      const button = StudioUI.el("button", "", category.name);
      button.type = "button";
      button.setAttribute(
        "aria-pressed",
        String(category.id === next.category),
      );
      button.onclick = () =>
        perform(() =>
          navigate("open_hook_presets", {
            ...current.configuration,
            selected_template_id: current.selected_template_id,
            category: category.id,
            page: 1,
          }),
        );
      tabs.append(button);
    }
    renderHookIntro(byId("hook-presets-intro"), next.hooks);
    for (const [index, item] of next.hooks.entries()) {
      grid.append(
        marketingHookCard({
          item,
          pause,
          message: status,
          index,
          selected: next.configuration?.hook?.id === item.hook_id,
          select: () =>
            perform(async () => {
              const configuration = {
                ...current.configuration,
                duration_policy: "adjust",
                hook: {
                  id: item.hook_id,
                  name: item.name,
                  display_prompt: item.display_prompt,
                },
              };
              if (current.selected_template_id)
                await navigate("open_marketing_studio", {
                  ...configuration,
                  marketing_template_id: current.selected_template_id,
                });
              else await navigate("open_marketing_presets", configuration);
            }),
        }),
      );
    }
    if (!next.hooks.length)
      grid.append(StudioUI.el("p", "", "No published hooks on this page."));
    byId("hook-presets-prev").disabled = next.page <= 1;
    byId("hook-presets-next").disabled = !next.has_next;
    byId("hook-presets-page").textContent = "Page " + next.page;
    const more = byId("hook-presets-more");
    more.hidden = !StudioUI.safe(next.studio_url);
    if (!more.hidden) more.href = next.studio_url;
  }
  for (const [id, offset] of [
    ["hook-presets-prev", -1],
    ["hook-presets-next", 1],
  ]) {
    byId(id).onclick = () =>
      perform(
        async () =>
          await navigate("open_hook_presets", {
            ...current.configuration,
            selected_template_id: current.selected_template_id,
            page: current.page + offset,
            category: current.category,
          }),
      );
  }
  byId("hook-presets-more").onclick = (event) =>
    openLink(event, event.currentTarget.href);
  return { render, pause };
}
