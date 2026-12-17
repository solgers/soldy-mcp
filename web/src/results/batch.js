(() => {
  const byId = (id) => document.getElementById(id);
  const grid = byId("grid");
  const notice = byId("notice");
  const active = new Set([
    "pending",
    "queued",
    "running",
    "processing",
    "in_progress",
    "generating",
    "submitted",
  ]);
  let batch;
  let disposed = false;
  let currentSingle;
  const polling = createResultPolling(update);
  let reading;
  let readFailures = 0;
  let needsInitialRead = false;

  function safe(value) {
    if (typeof value !== "string" || !URL.canParse(value)) return;
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      resultOrigins.includes(url.origin) &&
      !url.username &&
      !url.password
    )
      return url.href;
  }
  // Tool inputs stay within the creation card. Never copy private slots or
  // audio recordings into the text transcript or the batch query response.
  let inputs = [];
  function input(args) {
    if (batch || currentSingle || !args) return;
    const list = Array.isArray(args.requests)
      ? args.requests
      : [args.request || args];
    inputs = list.map((item) => ({
      prompt: item?.kind === "speech" ? item.text : item?.prompt,
      model: item?.model,
      ratio: item?.ratio,
      resolution: item?.resolution ?? item?.image_size,
      duration: item?.duration,
      num_images: item?.count,
    }));
  }
  function failure(message) {
    if (disposed) return;
    if (!batch && !currentSingle) grid.replaceChildren();
    notice.textContent = message;
    grid.setAttribute("aria-busy", "false");
  }
  // A submission receipt can say "succeeded" before it includes a URL.
  // Fetch its authorized result instead of briefly showing an empty preview.
  function receiptStatus(status) {
    return active.has(status) ||
      ["failed", "cancelled", "canceled"].includes(status)
      ? status
      : "submitted";
  }
  function needsRead(item) {
    return Boolean(
      item.task_id &&
        (active.has(item.status) ||
          item.status === "unavailable" ||
          item.status === "unknown"),
    );
  }
  function ready() {
    schedule(needsInitialRead);
  }
  function schedule(immediate = false) {
    if (disposed || reading) return;
    const waiting = currentSingle
      ? active.has(currentSingle.status)
      : batch?.items.some(needsRead);
    if (!waiting) return polling.stop();
    if (readFailures) notice.textContent = polling.message(readFailures);
    polling.schedule(readFailures, immediate && host.canCall());
  }
  function renderSingle(data) {
    if (
      !["image", "video", "audio"].includes(data.kind) ||
      typeof data.task_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(data.task_id) ||
      (currentSingle &&
        (data.task_id !== currentSingle.task_id ||
          data.kind !== currentSingle.kind))
    )
      return;
    const context = currentSingle || inputs[0];
    currentSingle = {
      ...data,
      model: data.model ?? data.task?.model ?? context?.model,
      prompt: data.prompt ?? context?.prompt,
      resolution: data.resolution ?? context?.resolution,
      ratio: data.ratio ?? context?.ratio,
      duration: data.duration ?? context?.duration,
      num_images:
        data.kind === "image"
          ? (data.num_images ?? context?.num_images)
          : undefined,
      voice_name:
        data.voice_name ?? data.task?.voice_name ?? context?.voice_name,
    };
    notice.textContent = "";
    grid.setAttribute("aria-busy", "false");
    gallery.single(currentSingle);
    ready();
  }
  function render(data) {
    if (disposed) return;
    // A host may redeliver the creation receipt when a card becomes visible.
    // Never roll back a task (or replace a playing preview) with that receipt.
    if (
      currentSingle &&
      (!data?.kind ||
        data.submitted ||
        data.task_id !== currentSingle.task_id ||
        data.kind !== currentSingle.kind ||
        !active.has(currentSingle.status))
    )
      return;
    if (
      batch &&
      (!data?.items ||
        data.submitted_count !== undefined ||
        !batch.items.some(needsRead))
    )
      return;
    if (data?.submitted === false) {
      grid.replaceChildren();
      grid.setAttribute("aria-busy", "false");
      notice.textContent =
        data.status === "insufficient_credits"
          ? "Not enough credits. No task was submitted."
          : "No task was submitted. Check the submission receipt.";
      return;
    }
    if (data?.kind && data?.task_id) {
      needsInitialRead = data.submitted === true;
      renderSingle(
        needsInitialRead || ["unknown", "unavailable"].includes(data.status)
          ? { ...data, status: receiptStatus(data.status) }
          : data,
      );
      return;
    }
    if (data?.voice && data?.submitted) {
      grid.replaceChildren();
      grid.setAttribute("aria-busy", "false");
      notice.textContent = `Voice clone ${data.voice.status}. Check your voices for updates.`;
      return;
    }
    const { media_type, items } = data ?? {};
    if (
      !["image", "video", "audio"].includes(media_type) ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 24 ||
      !items.every(
        (item, i) =>
          item?.index === i &&
          ((typeof item.task_id === "string" &&
            /^[A-Za-z0-9_-]{1,100}$/.test(item.task_id)) ||
            (!item.task_id &&
              ["unknown", "submission_failed", "not_submitted"].includes(
                item.status,
              ))),
      ) ||
      new Set(items.filter((item) => item.task_id).map((item) => item.task_id))
        .size !== items.filter((item) => item.task_id).length ||
      (batch &&
        (media_type !== batch.media_type ||
          items.length !== batch.items.length ||
          items.some((item, i) => item.task_id !== batch.items[i].task_id)))
    ) {
      failure("Could not load this batch.");
      return;
    }
    needsInitialRead = data.submitted_count > 0;
    batch = {
      media_type,
      items: items.map((item) => {
        // A replay can contain stale and newer entries at the same time.
        // Preserve each finished preview without suppressing other progress.
        const previous = batch?.items[item.index];
        if (previous && !needsRead(previous)) return previous;
        let status = item.status;
        if (status === "submitted") status = receiptStatus(item.task_status);
        if (status === "unknown" && item.task_id) status = "unavailable";
        return {
          ...inputs[inputs.length === 1 ? 0 : item.index],
          ...item,
          status,
          url: status === "succeeded" ? safe(item.url) : undefined,
          thumbnail_url: safe(item.thumbnail_url),
        };
      }),
    };
    notice.textContent = "";
    grid.setAttribute("aria-busy", "false");
    gallery.batch(batch);
    ready();
  }
  // The MCP bridge times out requests. Native callTool has no deadline and
  // may never settle, so only race read-only status checks against a timer.
  async function readStatus(tool, args, signal) {
    const result = host.call(tool, args, signal);
    if (host.capabilities().serverTools) return result;
    let timer;
    const timeout = new Promise((_, reject) => {
      const cancel = () => reject(Error("Status unavailable"));
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(cancel, 30000);
    });
    try {
      return await Promise.race([result, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function update(recover = false) {
    if (disposed || (reading && !recover)) return;
    // Only a genuine return to view can supersede an unacknowledged read.
    // Ignore late replies and keep the newer read's schedule intact.
    reading?.abort();
    const controller = new AbortController();
    reading = controller;
    const snapshot = currentSingle || batch;
    const stale = () =>
      controller.signal.aborted || snapshot !== (currentSingle || batch);
    try {
      if (!host.canCall()) throw Error("Status bridge unavailable");
      if (currentSingle) {
        const data = await readStatus(
          "show_quick_result",
          {
            media_type: currentSingle.kind,
            task_id: currentSingle.task_id,
          },
          controller.signal,
        );
        if (stale()) return;
        if (
          data?.task_id !== currentSingle.task_id ||
          data.kind !== currentSingle.kind ||
          data.status_tool !== "show_quick_result" ||
          !data.status ||
          ["unknown", "unavailable"].includes(data.status)
        )
          throw Error("Invalid task result");
        readFailures = 0;
        needsInitialRead = false;
        renderSingle(data);
      } else if (batch) {
        // Keep completed tiles untouched while the remaining tasks settle.
        const submitted = batch.items.filter(needsRead);
        if (!submitted.length) return;
        const result = await readStatus(
          "show_batch_results",
          {
            media_type: batch.media_type,
            task_ids: submitted.map((item) => item.task_id),
          },
          controller.signal,
        );
        if (stale()) return;
        if (
          result.media_type !== batch.media_type ||
          result.items?.length !== submitted.length ||
          result.items.some(
            (item, i) => item.task_id !== submitted[i].task_id || !item.status,
          )
        )
          throw Error("Invalid batch result");
        const updates = new Map(
          result.items.map((item) => [item.task_id, item]),
        );
        // A partial lookup outage must not discard working previews or stop
        // polling the other entries. Back off when every lookup failed.
        readFailures = result.items.every(
          (item) => item.status === "unavailable" || item.status === "unknown",
        )
          ? readFailures + 1
          : 0;
        render({
          media_type: batch.media_type,
          items: batch.items.map((item, index) =>
            updates.has(item.task_id)
              ? { ...updates.get(item.task_id), index }
              : item,
          ),
        });
      }
    } catch {
      if (stale()) return;
      readFailures++;
    } finally {
      if (reading === controller) {
        reading = undefined;
        schedule();
      }
    }
  }
  function dispose() {
    disposed = true;
    polling.stop();
    reading?.abort();
    gallery.dispose();
  }
  const host = connectSoldyCard({
    name: "Soldy generations",
    mapResult: resultForCard,
    render,
    input,
    failure,
    ready,
    dispose,
  });
  input(window.openai?.toolInput);
  const bridge = { capabilities: host.capabilities, call: host.request };
  const gallery = createResultGallery(
    grid,
    resultView(resultWebOrigin, safe, bridge),
    safe,
    bridge,
    active,
  );
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) dispose();
  });
})();
