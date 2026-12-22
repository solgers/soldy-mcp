// Both Quick card templates use this rule. Retryable lookup failures are
// normalized to "unavailable" before polling. Permanent ones stop here.
const terminalGenerationStates = new Set([
  "succeeded",
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "nsfw",
  "ip_detected",
  "lookup_failed",
  "submission_failed",
  "not_submitted",
]);

function isPendingGeneration(status) {
  return (
    typeof status === "string" &&
    status.length > 0 &&
    !terminalGenerationStates.has(status)
  );
}

// Shared by creation receipts and reopened Quick results. Each entry identifies
// one output inside a task, independently of its position in the carousel.
// biome-ignore lint/correctness/noUnusedVariables: included in both result resources
function createResultGallery(root, view, safe, host) {
  const { el, icon, modelName } = view;
  const pageSize = 12;
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const quick = "show_quick_result";
  const states = {
    failed: "Generation failed",
    nsfw: "Generation failed",
    ip_detected: "Generation failed",
    cancelled: "Canceled",
    canceled: "Canceled",
    unavailable: "Checking availability",
    lookup_failed: "Task unavailable",
    succeeded: "Preview unavailable",
    submission_failed: "Submission failed",
    not_submitted: "Not submitted",
  };
  let entries = [];
  let selected = 0;
  let current;
  const tiles = new Map();
  let page = 0;
  let grid;
  let count;
  let pageNumber;
  let previous;
  let next;
  let signature;
  let stripKey;
  const thumbnailTimers = new Set();
  let disposed = false;
  const strip = el("nav", "result-thumbs");
  strip.setAttribute("aria-label", "Generation thumbnails");

  function placeholder(data) {
    const waiting = Boolean(data.job_id) && isPendingGeneration(data.status);
    const state =
      data.status === "unavailable"
        ? states.unavailable
        : waiting
          ? ["waiting", "pending", "queued"].includes(data.status)
            ? "Queued"
            : "Generating"
          : states[data.status] || "Status unknown";
    const box = el("div", "result-wait");
    const stage = el("div", "wait-stage");
    const badge = el("span", "generation-status", state);
    badge.setAttribute("role", "status");
    badge.setAttribute("aria-busy", String(waiting));
    stage.append(badge);
    if (data.grouped && !waiting) {
      box.append(stage);
      return box;
    }
    const info = el("div", "wait-info");
    const title = el("div", "wait-title");
    const prompt = text(data.prompt);
    const name = data.kind[0].toUpperCase() + data.kind.slice(1);
    const ratio =
      data.ratio === "square" || data.resolution === "square"
        ? "1:1"
        : text(data.ratio);
    const summary = [
      modelName(data),
      ratio,
      data.resolution !== "square" && data.resolution,
      Number.isFinite(data.duration) && `${data.duration} s`,
      text(data.voice_name),
      data.num_images > 1 && `${data.num_images} images`,
      view.credits(data),
    ]
      .filter(Boolean)
      .join(", ");
    title.append(
      el("strong", "", prompt || text(data.voice_name) || name),
      el("span", "", summary),
    );
    info.append(icon(data.kind), title);
    box.append(stage, info);
    if (prompt) {
      const copy = el("p", "wait-prompt", prompt);
      copy.tabIndex = 0;
      box.append(copy);
    }
    return box;
  }

  function renewalFor(data) {
    if (data.media_variant !== "original" || data.kind === "audio") return;
    const { job_id, kind: media_type, output } = data;
    return {
      expiresAt: data.media_expires_at,
      async read() {
        const name = data.grouped ? "show_generation_by_ids" : quick;
        const args = data.grouped
          ? { jobs: [{ index: data.job_index ?? data.index, job_id }] }
          : { media_type, job_id };
        const reply =
          !host.capabilities().serverTools && window.openai?.callTool
            ? await window.openai.callTool(name, args)
            : await host.call("tools/call", { name, arguments: args });
        const result = resultForCard(reply?.structuredContent, reply?._meta);
        const row = data.grouped ? result?.items?.[0] : result;
        const url = data.grouped ? row?.url : row?.urls?.[output];
        if (
          disposed ||
          reply?.isError ||
          row?.job_id !== job_id ||
          row.status !== "succeeded" ||
          row.media_variant !== "original" ||
          !safe(url) ||
          !(Date.parse(row.media_expires_at) > Date.now()) ||
          (data.grouped
            ? row.kind !== media_type || result.items.length !== 1
            : row.kind !== media_type ||
              row.status_tool !== quick ||
              !Array.isArray(row.urls) ||
              row.urls.length !== data.urls.length ||
              !row.urls.every(safe))
        )
          throw Error("Invalid result renewal");
        // One entitlement-checked read renews every output of this task.
        // Preserve the current media element and the other tasks' previews.
        const poster = row.poster ?? row.thumbnail_url;
        for (const entry of entries) {
          if (entry.job_id !== job_id || entry.media_variant !== "original")
            continue;
          entry.url = data.grouped ? url : row.urls[entry.output];
          entry.media_expires_at = row.media_expires_at;
          entry.poster = safe(poster) ? poster : undefined;
          if (data.grouped) entry.thumbnail_url = entry.poster;
        }
        if (data.grouped) {
          const tile = tiles.get(data.index);
          if (tile) tile.key = JSON.stringify(entries[data.index]);
        } else {
          signature = JSON.stringify([selected, entries[selected]]);
          draw();
        }
        return { url, expiresAt: row.media_expires_at, poster };
      },
    };
  }

  function preview(figure, data) {
    const { kind, output, url } = data;
    const media = document.createElement(kind === "image" ? "img" : kind);
    const label = `${kind} ${(data.grouped ? data.index : selected) + 1}`;
    if (kind === "image") {
      media.alt = label;
      media.decoding = "async";
      if (data.grouped) media.loading = "lazy";
    } else {
      media.controls = true;
      media.playsInline = true;
      media.preload = "metadata";
      media.setAttribute("aria-label", label);
      if (kind === "video" && safe(data.poster)) media.poster = data.poster;
    }
    const renewal = renewalFor(data);
    const download = SoldyDownload.control(
      url,
      kind,
      output,
      data.job_id,
      host,
      renewal,
      true,
    );
    const panel = view.present(figure, data, media, download, output);
    const loading = el("span", "generation-status", "Loading preview");
    loading.setAttribute("role", "status");
    loading.setAttribute("aria-busy", "true");
    if (kind !== "audio") {
      panel.append(loading);
      media.addEventListener(kind === "image" ? "load" : "loadedmetadata", () =>
        loading.remove(),
      );
    }
    const previewExpiry = Date.parse(data.media_expires_at);
    let retried = false;
    const visible = () =>
      !disposed &&
      (data.grouped
        ? tiles.get(data.index)?.media === media
        : current === media);
    let thumbnail =
      data.grouped && kind === "image" && safe(data.thumbnail_url);
    media.addEventListener("error", async () => {
      if (!visible()) return;
      if (thumbnail && thumbnail !== url) {
        thumbnail = undefined;
        media.src = url;
        return;
      }
      if (renewal && !retried && previewExpiry <= Date.now() + 5000) {
        retried = true;
        try {
          const next = await renewal.read();
          if (!visible()) return;
          if (kind === "video" && safe(next.poster)) media.poster = next.poster;
          media.src = next.url;
          return;
        } catch {
          /* Keep access failures local to the selected preview. */
        }
      }
      if (visible())
        panel.replaceChildren(
          el("p", "result-unavailable", "Preview unavailable."),
        );
    });
    media.src = thumbnail || url;
    if (data.grouped) {
      figure.tabIndex = 0;
      // The action buttons disable while waiting for the host. Keep focus on
      // the tile so keyboard and touch users can still read the response.
      figure.onclick = (event) => {
        if (event.target.closest(".batch-actions button:disabled"))
          figure.focus({ preventScroll: true });
      };
      figure.onpointerup = (event) => {
        if (event.pointerType !== "touch") return;
        // Tapping an audio seek track can change its value without focusing it.
        // Keep the tile actions accessible without stealing player focus.
        const control = event.target.closest("button,input");
        (control || figure).focus({ preventScroll: true });
      };
      return media;
    }
    figure.classList.add("single-result");
    if (entries.length > 1)
      figure.insertBefore(strip, figure.querySelector(".result-summary"));
    return media;
  }

  function clearThumbnails() {
    for (const timer of thumbnailTimers) clearTimeout(timer);
    thumbnailTimers.clear();
    strip.replaceChildren();
  }

  function thumbnails(start) {
    const items = entries.slice(start, start + pageSize);
    const key = JSON.stringify([
      start,
      items.map((d) => [d.status, d.url, d.poster, d.thumbnail_url]),
    ]);
    if (key === stripKey) return;
    stripKey = key;
    clearThumbnails();
    const queue = [];
    const arrow = (name, step) => {
      const button = el("button", "thumb-page", step > 0 ? "›" : "‹");
      button.type = "button";
      button.setAttribute("aria-label", name);
      button.onclick = () => select(start + step);
      strip.append(button);
    };
    if (start) arrow("Previous page", -pageSize);
    for (const [offset, data] of items.entries()) {
      const index = start + offset;
      const name = `${data.kind[0].toUpperCase() + data.kind.slice(1)} ${index + 1}`;
      const button = el("button", "result-thumb");
      button.type = "button";
      button.dataset.index = String(index);
      button.dataset.kind = data.kind;
      button.setAttribute("aria-label", `Preview ${name}`);
      button.title =
        name +
        " · " +
        (states[data.status] && !data.url ? states[data.status] : data.status);
      button.onclick = () => select(index);
      if (!data.url) {
        button.textContent = String(index + 1);
        if (isPendingGeneration(data.status))
          button.setAttribute("aria-busy", "true");
        else button.classList.add("thumb-error");
      } else {
        const src =
          data.thumbnail_url ||
          (data.kind === "image" ? data.url : data.poster);
        button.append(icon(data.kind));
        if (safe(src))
          queue.push((done) => {
            const img = el("img", "");
            img.alt = "";
            img.decoding = "async";
            const timer = setTimeout(() => finish(false), 15000);
            thumbnailTimers.add(timer);
            function finish(loaded) {
              thumbnailTimers.delete(timer);
              clearTimeout(timer);
              img.onload = img.onerror = null;
              if (loaded) img.className = "ready";
              else img.remove();
              if (!disposed && key === stripKey) done();
            }
            img.onload = () => finish(true);
            img.onerror = () => finish(false);
            button.append(img);
            img.src = src;
          });
        if (data.kind === "audio" && entries.length > 1)
          button.append(el("span", "", String(index + 1)));
      }
      strip.append(button);
    }
    if (start + pageSize < entries.length) arrow("Next page", pageSize);
    const advance = () => queue.shift()?.(advance);
    for (let i = 0; i < 3; i++) advance();
  }

  function select(index) {
    if (disposed || !entries[index]) return;
    selected = index;
    draw();
    focusSelection();
  }
  function focusSelection() {
    const target = strip.querySelector('[aria-pressed="true"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  strip.onkeydown = (event) => {
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      Home: -selected,
      End: entries.length - 1 - selected,
    }[event.key];
    if (!Number.isInteger(step)) return;
    event.preventDefault();
    select(selected + step);
  };

  function draw() {
    if (selected >= entries.length) selected = 0;
    const data = entries[selected];
    const restoreFocus =
      document.activeElement && strip.contains(document.activeElement);
    if (entries.length > 1) {
      thumbnails(Math.floor(selected / pageSize) * pageSize);
    } else if (stripKey) {
      stripKey = undefined;
      clearThumbnails();
    }
    strip.hidden = entries.length === 1;
    for (const button of strip.querySelectorAll("[data-index]"))
      button.setAttribute(
        "aria-pressed",
        String(Number(button.dataset.index) === selected),
      );
    // Updating another pending item must not restart a playing video or speech.
    const key = JSON.stringify([selected, data]);
    if (signature === key) {
      if (restoreFocus && !strip.contains(document.activeElement))
        focusSelection();
      return;
    }
    signature = key;
    current?.pause?.();
    current = undefined;
    const figure = el("figure", "result-focus");
    if (data.url) current = preview(figure, data);
    else figure.append(placeholder(data), strip);
    root.replaceChildren(figure);
    if (restoreFocus) focusSelection();
  }

  function single(data) {
    const urls =
      Array.isArray(data.urls) && data.status === "succeeded" ? data.urls : [];
    const count =
      urls.length ||
      (isPendingGeneration(data.status) && Number.isInteger(data.num_images)
        ? Math.max(1, Math.min(pageSize, data.num_images))
        : 1);
    entries = Array.from({ length: count }, (_, output) => ({
      ...data,
      output,
      status_tool: quick,
      url: safe(urls[output]) ? urls[output] : undefined,
    }));
    draw();
  }
  // Independent requests retain their own player, controls and pending state.
  // Only mount the current page and never reparent an unchanged playing tile.
  function mountGrid() {
    const header = el("header", "batch-header");
    count = el("span", "batch-count");
    count.setAttribute("role", "status");
    header.append(el("strong", "", "Generations"), count);
    grid = el("div", "batch-grid");
    if (entries.length > pageSize) {
      function arrow(label, step) {
        const button = el("button", "", step > 0 ? "›" : "‹");
        button.type = "button";
        button.setAttribute("aria-label", label);
        button.onclick = () => {
          page += step;
          renderPage();
          grid.scrollTop = 0;
          if (button.disabled) (step > 0 ? previous : next).focus();
        };
        return button;
      }
      previous = arrow("Previous page", -1);
      next = arrow("Next page", 1);
      pageNumber = el("span", "");
      header.append(previous, pageNumber, next);
    }
    root.replaceChildren(header, grid);
  }
  function renderPage() {
    if (!grid) mountGrid();
    const start = page * pageSize;
    const total = entries.length;
    const ready = entries.filter((item) => item.url).length;
    const summary =
      ready === total ? String(total) : `${ready} of ${total} ready`;
    if (count.textContent !== summary) count.textContent = summary;
    if (pageNumber) {
      pageNumber.textContent = `${page + 1} / ${Math.ceil(total / pageSize)}`;
      previous.disabled = !page;
      next.disabled = start + pageSize >= total;
    }
    for (const [index, tile] of tiles) {
      if (index >= start && index < start + pageSize) continue;
      tile.media?.pause?.();
      tile.figure.remove();
      tiles.delete(index);
    }
    for (const data of entries.slice(start, start + pageSize)) {
      const { index } = data;
      const key = JSON.stringify(data);
      const old = tiles.get(index);
      if (old?.key === key) continue;
      const figure = old?.figure || el("figure", "batch-tile");
      if (!old) {
        figure.setAttribute("aria-label", `${data.kind} ${index + 1}`);
        grid.append(figure);
      }
      old?.media?.pause?.();
      figure.replaceChildren();
      const tile = { figure, key };
      tiles.set(index, tile);
      if (data.url) tile.media = preview(figure, data);
      else figure.append(placeholder(data));
    }
  }
  function batch({ items, media_type }) {
    entries = items.map((item, i) => {
      const prior = entries[i];
      if (
        prior?.url &&
        prior.job_id === item.job_id &&
        prior.media_variant === item.media_variant &&
        Date.parse(prior.media_expires_at) > Date.parse(item.media_expires_at)
      )
        return prior;
      return {
        ...item,
        index: i,
        kind: item.kind ?? media_type,
        output: 0,
        grouped: true,
        status_tool: quick,
        poster: item.thumbnail_url,
      };
    });
    renderPage();
  }
  function dispose() {
    disposed = true;
    for (const tile of tiles.values()) tile.media?.pause?.();
    tiles.clear();
    clearThumbnails();
    current?.pause?.();
  }
  return { single, batch, dispose };
}

// Hosts can replay saved tool outputs long after a conversation was closed.
// Keep the old field local to restoration. All follow-up reads use job_id.
function restoreReceipt(row) {
  if (!row?.task_id) return row;
  const { task_id, ...current } = row;
  return { ...current, job_id: current.job_id ?? task_id };
}

// Resolve widget-only fields by identity, including partial batch responses.
function resultForCard(data, meta) {
  // Keep sparse job indices separate from the dense positions used by the grid.
  // A missing job has a receipt but no item. Never shift another preview into its slot.
  if (
    typeof data?.all_found === "boolean" &&
    Array.isArray(data.jobs) &&
    Array.isArray(data.items)
  ) {
    const byId = new Map(data.items.map((item) => [item.id, item]));
    const items = data.jobs
      .map(restoreReceipt)
      .map(({ index: job_index, job_id, status, type, retryable }, index) => {
        const item = byId.get(job_id);
        const matched = item?.type === type && item?.status === status;
        const results =
          matched && status === "completed" ? item.results : undefined;
        return {
          ...(matched && item.params),
          index,
          job_index,
          job_id,
          kind: type,
          model: item?.model,
          status: !matched
            ? status === "lookup_failed" && retryable === false
              ? "lookup_failed"
              : "unavailable"
            : status === "completed"
              ? "succeeded"
              : status,
          url: results?.rawUrl,
          thumbnail_url: results?.thumbnailUrl,
        };
      });
    data = { media_type: "mixed", items };
  } else if (Array.isArray(data?.items)) {
    data = { ...data, items: data.items.map(restoreReceipt) };
  } else {
    data = restoreReceipt(data);
  }
  const speech = restoreReceipt(meta?.["soldy/speechText"]);
  if (
    data?.kind === "audio" &&
    data.mode === "speech" &&
    data.status === "succeeded" &&
    data.job_id &&
    data.job_id === speech?.job_id &&
    typeof speech.text === "string"
  ) {
    return { ...data, prompt: speech.text };
  }
  const images = meta?.["soldy/referenceImages"];
  if (!images || !Array.isArray(data?.items) || data.media_type === "audio")
    return data;
  return {
    ...data,
    items: data.items.map((item) => {
      const references = images[item?.job_id];
      return item?.kind !== "audio" &&
        item?.status === "succeeded" &&
        Array.isArray(references)
        ? { ...item, references }
        : item;
    }),
  };
}
