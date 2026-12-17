// biome-ignore lint/correctness/noUnusedVariables: called by the assembled Marketing presets
function createMarketingTemplateBrowser({
  section,
  grid,
  tabs,
  fetchPage,
  canFill,
  select,
  describe,
  showCaptions = true,
  examples,
}) {
  const filters = section.querySelector(".template-tabs");
  const viewport = section.querySelector(".template-scroll");
  const feedback = section.querySelector(".template-feedback");
  const seen = new Set();
  const visible = new Set();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let active,
    page,
    more,
    loading,
    version = 0;

  function playback(video) {
    if (document.hidden || reduced.matches || !visible.has(video)) {
      video.pause();
      return;
    }
    if (!video.src) video.src = video.dataset.preview;
    video.play().catch(() => {});
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting, intersectionRatio } of entries) {
        if (!grid.contains(target)) continue;
        if (isIntersecting && intersectionRatio >= 0.4) visible.add(target);
        else visible.delete(target);
        playback(target);
      }
    },
    { threshold: [0, 0.4] },
  );
  const refreshPlayback = () => visible.forEach(playback);
  document.addEventListener("visibilitychange", refreshPlayback);
  reduced.addEventListener("change", refreshPlayback);

  function append(result) {
    page = result.page;
    more = result.more;
    for (const group of result.items) {
      const items = examples ? examples(group) : [group];
      const container = examples
        ? StudioUI.el("article", "template-group")
        : grid;
      const samples = examples
        ? StudioUI.el("div", "template-samples")
        : container;
      if (examples) container.append(samples);
      for (const [index, item] of items.entries()) {
        const { id, name, label, poster, preview } = describe(item);
        if (seen.has(id)) continue;
        seen.add(id);
        const tile = StudioUI.button("", "template-tile", () =>
          select(item, tile),
        );
        tile.dataset.templateId = id;
        tile.setAttribute(
          "aria-label",
          examples ? `Use ${name} sample ${index + 1}` : `Use ${name}`,
        );
        if (StudioUI.safe(poster)) {
          const img = document.createElement("img");
          img.alt = "";
          img.decoding = "async";
          img.loading = "lazy";
          img.src = poster;
          tile.append(img);
        }
        if (StudioUI.safe(preview)) {
          const video = document.createElement("video");
          video.muted = true;
          video.loop = true;
          video.playsInline = true;
          video.preload = "none";
          video.dataset.preview = preview;
          video.onplaying = () => video.classList.add("playing");
          video.onerror = () => {
            video.hidden = true;
            observer.unobserve(video);
            visible.delete(video);
          };
          tile.append(video);
          observer.observe(video);
        }
        if (showCaptions && !examples) {
          const caption = StudioUI.el("span", "template-caption");
          if (label) caption.append(StudioUI.el("small", "", label));
          caption.append(StudioUI.el("strong", "", name));
          tile.append(caption);
        }
        samples.append(tile);
      }
      if (examples && samples.childElementCount) {
        const details = describe(group);
        const footer = StudioUI.el("div", "template-group-footer");
        const copy = StudioUI.el("div", "");
        copy.append(StudioUI.el("strong", "", details.name));
        if (group.description)
          copy.append(StudioUI.el("small", "", group.description));
        footer.append(
          copy,
          StudioUI.button("Try", "template-try", () => select(items[0])),
        );
        container.append(footer);
        grid.append(container);
      }
    }
    feedback.textContent =
      seen.size || more ? "" : "No templates in this category.";
  }
  function fillViewport() {
    if (
      seen.size > 0 &&
      seen.size < 8 &&
      matchMedia("(min-width: 640px)").matches &&
      canFill() &&
      more &&
      !section.hidden
    )
      void load();
  }
  async function load() {
    if (loading || !more || section.hidden) return;
    const token = version;
    loading = true;
    feedback.textContent = "Loading templates…";
    try {
      const result = await fetchPage(active, page + 1);
      if (token === version) {
        const previousSize = seen.size;
        append(result);
        if (seen.size > previousSize) queueMicrotask(fillViewport);
      }
    } catch (error) {
      if (token === version)
        feedback.textContent =
          error.message ||
          "Could not load templates. Select the category to retry.";
    } finally {
      if (token === version) loading = false;
    }
  }
  function pause() {
    version++;
    loading = false;
    more = false;
    observer.disconnect();
    for (const video of visible) video.pause();
    visible.clear();
  }
  function start(tab, firstPage) {
    pause();
    active = tab;
    page = 0;
    more = true;
    seen.clear();
    grid.replaceChildren();
    feedback.textContent = "";
    viewport.scrollTop = 0;
    for (const button of filters.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
    }
    if (firstPage) {
      append(firstPage);
      queueMicrotask(fillViewport);
    } else void load();
  }
  function setTabs(values) {
    filters.replaceChildren();
    for (const [key, label] of values) {
      const button = StudioUI.button(label, "", () => start(key));
      button.dataset.tab = key;
      filters.append(button);
    }
  }
  setTabs(tabs);
  function nearEnd() {
    return (
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 48
    );
  }
  viewport.addEventListener(
    "scroll",
    () => {
      if (nearEnd()) void load();
    },
    { passive: true },
  );
  // The initial three previews can fit in a single row without native overflow.
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY > 0 && nearEnd()) void load();
    },
    { passive: true },
  );
  let touchY;
  viewport.addEventListener(
    "touchstart",
    (e) => {
      touchY = e.touches[0]?.clientY;
    },
    { passive: true },
  );
  viewport.addEventListener(
    "touchmove",
    (e) => {
      if (touchY - e.touches[0]?.clientY > 16 && nearEnd()) void load();
    },
    { passive: true },
  );
  viewport.addEventListener("keydown", (e) => {
    if (["ArrowDown", "PageDown", "End"].includes(e.key) && nearEnd())
      void load();
  });
  return { start, pause, fillViewport, setTabs };
}
