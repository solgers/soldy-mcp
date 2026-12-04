function addHookPoster(container, url, eager = false) {
  if (!StudioUI.safe(url)) return;
  const poster = new Image();
  poster.alt = "";
  poster.loading = eager ? "eager" : "lazy";
  poster.decoding = "async";
  poster.onload = () => poster.classList.add("loaded");
  poster.onerror = () => poster.remove();
  poster.src = url;
  container.append(poster);
}

function renderHookIntro(container, items) {
  const template = document.getElementById("hook-intro-template");
  container.replaceChildren(template.content.cloneNode(true));
  const art = container.querySelector(".hook-intro-art");
  const posters = items.map((item) => item.poster_url).filter(StudioUI.safe);
  if (posters.length < 3) return;
  const featured =
    posters.length >= 5 ? posters.slice(0, 5) : posters.slice(0, 3);
  for (const [index, url] of featured.entries()) {
    const tile = StudioUI.el("span", "hook-intro-tile");
    tile.dataset.position = String(index - Math.floor(featured.length / 2));
    addHookPoster(tile, url);
    art.append(tile);
  }
}

// Shared by the Hooks gallery and the Marketing Hook picker.
function marketingHookCard({
  item,
  index,
  pause,
  message,
  select,
  targetLabel,
  disabledLabel = "No compatible ad template",
  disabled = false,
  selected = false,
}) {
  const card = StudioUI.el("article", "hook-tile");
  const media = StudioUI.el("div", "hook-tile-media");
  const copy = StudioUI.el("div", "hook-tile-copy");
  const title = StudioUI.el("h3", "hook-tile-title", item.name);
  const description = item.description?.trim() || item.display_prompt?.trim();
  const choose = StudioUI.button("", "hook-select", select);
  choose.setAttribute("aria-label", item.name);
  choose.setAttribute("aria-pressed", String(selected));
  choose.disabled = disabled;
  card.append(media, copy, choose);
  copy.append(title);
  if (description) {
    const caption = StudioUI.el("p", "hook-tile-caption", description);
    caption.title = description;
    copy.append(caption);
  }
  if (targetLabel || disabled) {
    copy.append(
      StudioUI.el(
        "p",
        "hook-tile-target",
        disabled ? disabledLabel : targetLabel,
      ),
    );
  }
  addHookPoster(media, item.poster_url, index < 5);
  if (!StudioUI.safe(item.video_url)) return card;

  const sound = StudioUI.button("", "hook-sound", toggleSound);
  sound.append(StudioUI.el("span", "hook-sound-icon"));
  card.append(sound);

  let video;
  function updateSound() {
    const audible = video && !video.muted && !video.paused;
    sound.setAttribute(
      "aria-label",
      audible ? `Mute: ${item.name}` : `Play hook: ${item.name}`,
    );
    sound.dataset.audible = String(Boolean(audible));
  }
  function preview(muted) {
    pause(video);
    if (!video) {
      video = StudioUI.el("video", "hook-tile-video");
      video.playsInline = true;
      video.loop = true;
      video.preload = "none";
      video.setAttribute("aria-hidden", "true");
      video.onplaying = () => {
        video.classList.add("playing");
        updateSound();
      };
      video.onpause = () => {
        if (!video?.paused) return;
        video.muted = true;
        video.classList.remove("playing");
        updateSound();
      };
      video.onerror = () => {
        video.remove();
        video = undefined;
        updateSound();
        message.textContent = "Preview unavailable. Try again.";
      };
      video.src = item.video_url;
      media.append(video);
    }
    video.muted = muted;
    video.play().catch(() => {});
    updateSound();
  }
  function toggleSound() {
    if (video && !video.paused && !video.muted) {
      video.muted = true;
      updateSound();
    } else {
      preview(false);
    }
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  card.addEventListener("pointerenter", (event) => {
    if (
      event.pointerType === "mouse" &&
      !reducedMotion.matches &&
      (!video || video.paused)
    )
      preview(true);
  });
  card.addEventListener("pointerleave", () => {
    if (video?.muted) video.pause();
  });
  updateSound();
  return card;
}

// biome-ignore lint/correctness/noUnusedVariables: assembled with the Marketing controller
function createMarketingHooks({ tool, getState, select }) {
  const byId = (id) => document.getElementById(id),
    dialog = byId("hook-dialog"),
    scroll = dialog.querySelector(".dialog-scroll"),
    grid = byId("hook-grid"),
    message = byId("hook-message"),
    pages = byId("hook-pages"),
    previous = byId("hook-prev"),
    next = byId("hook-next");
  let revision = 0,
    currentPage = 1,
    trigger;
  const pause = (except) =>
    grid.querySelectorAll("video").forEach((video) => {
      if (video !== except) video.pause();
    });
  async function load(page) {
    const request = ++revision;
    currentPage = page;
    pause();
    pages.hidden = true;
    scroll.scrollTop = 0;
    message.textContent = "Loading hooks…";
    renderHookIntro(byId("hook-intro"), []);
    grid.replaceChildren(
      ...Array.from({ length: 10 }, () => {
        const placeholder = StudioUI.el("div", "hook-tile hook-skeleton");
        placeholder.append(StudioUI.el("div", "hook-tile-media"));
        placeholder.setAttribute("aria-hidden", "true");
        return placeholder;
      }),
    );
    byId("hook-retry").hidden = true;
    try {
      const result = await tool("list_hook_presets", {
        marketing_template_id: getState().marketing_template_id,
        limit: 24,
        page,
      });
      if (request !== revision || !dialog.open) return;
      const items = [...(result.presets || []), ...(result.user || [])];
      grid.replaceChildren();
      message.textContent = items.length ? "" : "No hooks on this page.";
      renderHookIntro(byId("hook-intro"), items);
      for (const [index, item] of items.entries()) {
        grid.append(
          marketingHookCard({
            item,
            pause,
            message,
            index,
            disabled: item.compatible === false,
            disabledLabel: "Unavailable for this template",
            selected: getState().hook?.id === item.hook_id,
            select() {
              select(
                {
                  id: item.hook_id,
                  name: item.name,
                  display_prompt: item.display_prompt,
                },
                item.duration_range,
              );
              dialog.close();
            },
          }),
        );
      }
      pages.hidden = page <= 1 && !result.has_next;
      previous.disabled = page <= 1;
      next.disabled = !result.has_next;
      byId("hook-page").textContent = `Page ${page}`;
    } catch (error) {
      if (request === revision && dialog.open) {
        grid.replaceChildren();
        message.textContent = "Could not load hooks: " + error.message;
        byId("hook-retry").hidden = false;
      }
    }
  }
  byId("hook-close").onclick = () => dialog.close();
  byId("hook-retry").onclick = () => load(currentPage);
  previous.onclick = () => load(currentPage - 1);
  next.onclick = () => load(currentPage + 1);
  dialog.addEventListener("close", () => {
    revision++;
    pause();
    document.body.classList.remove("hook-dialog-open");
    trigger?.setAttribute("aria-expanded", "false");
    trigger?.focus();
  });
  return {
    open(button) {
      trigger = button;
      trigger.setAttribute("aria-expanded", "true");
      dialog.showModal();
      document.body.classList.add("hook-dialog-open");
      load(1);
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
}
