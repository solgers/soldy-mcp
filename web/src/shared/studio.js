const StudioUI = (() => {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const byId = (id) => document.getElementById(id);
  const safe = (value) => {
    try {
      const u = new URL(value);
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  };
  const button = (text, cls, click) => {
    const n = el("button", cls, text);
    n.type = "button";
    n.onclick = click;
    return n;
  };
  function image(asset, full = false) {
    const frame = el("span", "thumbnail", "Image"),
      url = full ? asset.url : asset.thumbnail_url || asset.url;
    if (safe(url)) {
      const img = new Image();
      img.alt = asset.name || "Media preview";
      img.loading = "lazy";
      img.decoding = "async";
      img.onload = () => {
        frame.firstChild?.nodeType === Node.TEXT_NODE &&
          frame.firstChild.remove();
        img.classList.add("ready");
      };
      img.onerror = () => {
        img.remove();
        frame.textContent = "Preview unavailable";
      };
      img.src = url;
      frame.append(img);
    }
    return frame;
  }
  function tile(asset, label, choose, remove) {
    const wrap = el("div", "material-tile"),
      target = button("", "", choose);
    target.setAttribute(
      "aria-label",
      asset ? "Preview or replace " + label : "Add " + label,
    );
    if (asset && safe(asset.thumbnail_url || asset.url)) {
      const img = new Image();
      img.src = asset.thumbnail_url || asset.url;
      img.alt = asset.name || label;
      img.onerror = () => {
        img.remove();
        target.prepend(el("span", "plus", "+"));
      };
      target.append(img, el("span", "material-name", asset.name || label));
    } else
      target.append(
        el("span", "plus", "+"),
        el("span", "", asset ? "Use " + label : label),
      );
    wrap.append(target);
    if (asset && remove) {
      const del = button("×", "remove", remove);
      del.setAttribute("aria-label", "Remove " + (asset.name || label));
      wrap.append(del);
    }
    return wrap;
  }
  function picker(callTool, getCapabilities) {
    const dialog = byId("material-dialog"),
      grid = byId("material-grid"),
      detail = byId("material-detail"),
      message = byId("material-message");
    const tabs = byId("material-tabs"),
      back = byId("material-back"),
      more = byId("material-more"),
      file = byId("material-file");
    const confirm = byId("material-confirm"),
      use = byId("material-use"),
      selectionCount = confirm.querySelector(".selection-count");
    const linkFooter = byId("material-link");
    const gridSelection = !linkFooter;
    const categories = byId("element-categories");
    const origins = byId("upload-origins");
    let uploadOrigin = "recast_studio";
    let elementCategory = "product";
    let nextCursor,
      context,
      selected,
      previewingCurrent = false,
      session = 0,
      page = 1,
      source = "uploads",
      hasMore = false,
      searchTimer,
      items = [],
      busy = false;
    const local = [];
    const selectionKey = (asset) =>
      (context?.library && asset?.id) ||
      (asset?.id?.startsWith("mlib_") ? asset.id : asset?.url);
    const unique = (rows) => [
      ...new Map(
        rows.filter((a) => safe(a.url)).map((a) => [selectionKey(a), a]),
      ).values(),
    ];
    function setDetail(asset, current = false) {
      // A late list/search response must not replace the user's open preview.
      session++;
      clearTimeout(searchTimer);
      busy = false;
      selected = asset;
      previewingCurrent = current;
      byId("material-dialog-title").textContent = "Preview " + context.label;
      grid.hidden = true;
      detail.hidden = false;
      tabs.hidden = true;
      categories.hidden = true;
      if (origins) origins.hidden = true;
      more.hidden = true;
      back.hidden = false;
      if (linkFooter) linkFooter.hidden = true;
      confirm.hidden = false;
      selectionCount.hidden = current;
      use.disabled = false;
      use.textContent = current ? "Change media" : "Use this image";
      message.textContent = "";
      const img = new Image();
      img.alt = asset.name || "Media preview";
      img.src = asset.url;
      img.onerror = () => {
        message.textContent =
          "Preview unavailable. Return to the library to choose another image.";
      };
      detail.replaceChildren(img, el("p", "", asset.name || "Reference image"));
      use.focus();
    }
    function updateGridSelection() {
      selectionCount.hidden = false;
      selectionCount.textContent = selected ? "1 / 1" : "0 / 1";
      use.textContent = "Confirm";
      use.disabled = !selected || busy;
      for (const item of grid.querySelectorAll("button[data-material-key]")) {
        item.setAttribute(
          "aria-pressed",
          String(item.dataset.materialKey === selectionKey(selected)),
        );
      }
    }
    function draw() {
      byId("material-dialog-title").textContent = "Choose " + context.label;
      detail.hidden = true;
      grid.hidden = false;
      tabs.hidden = false;
      if (origins) {
        origins.hidden = source !== "uploads";
        for (const tab of origins.querySelectorAll("[data-origin]"))
          tab.setAttribute(
            "aria-pressed",
            String(tab.dataset.origin === uploadOrigin),
          );
      }
      categories.hidden = source !== "elements";
      for (const tab of categories.querySelectorAll("[data-category]")) {
        tab.hidden =
          context.library === "products" && tab.dataset.category !== "product";
        tab.setAttribute(
          "aria-pressed",
          String(tab.dataset.category === elementCategory),
        );
      }
      back.hidden = true;
      if (linkFooter) linkFooter.hidden = false;
      confirm.hidden = !gridSelection;
      previewingCurrent = false;
      more.hidden = !hasMore;
      grid.replaceChildren();
      if (
        file &&
        source === "uploads" &&
        !context.library &&
        getCapabilities().can_upload
      ) {
        const card = el("div", "media-option upload-option"),
          upload = button("", "", () => file.click());
        const thumb = el("span", "thumbnail");
        thumb.append(
          el("span", "plus", "+"),
          el("span", "", gridSelection ? "Upload media" : "Upload image"),
        );
        upload.append(thumb);
        upload.disabled = busy;
        card.append(upload);
        grid.append(card);
      }
      for (const a of unique(items)) {
        const card = el("div", "media-option"),
          select = button("", "", () => {
            if (!gridSelection) return setDetail(a);
            selected = selectionKey(selected) === selectionKey(a) ? null : a;
            updateGridSelection();
          });
        select.setAttribute(
          "aria-label",
          (gridSelection ? "Select " : "Preview ") + (a.name || "Media"),
        );
        select.dataset.materialKey = selectionKey(a);
        select.title = a.name || "Media";
        select.append(image(a));
        if (!gridSelection)
          select.append(el("div", "name", a.name || "Untitled asset"));
        card.append(select);
        grid.append(card);
      }
      if (gridSelection) updateGridSelection();
      if (!items.length && !busy)
        message.textContent = context.library
          ? "No matching " +
            (source === "elements"
              ? "products"
              : context.library === "avatars"
                ? "avatars"
                : "images") +
            "."
          : source === "uploads"
            ? gridSelection
              ? getCapabilities().can_upload
                ? ""
                : "No images available."
              : "Upload an image or paste an image link to get started."
            : "No matching images. Load more or switch to Uploads.";
    }
    async function load(append = false) {
      const current = ++session;
      const search = byId("material-search").value.trim();
      if (!append) nextCursor = undefined;
      more.hidden = true;
      message.textContent = "";
      busy = true;
      if (!append) {
        hasMore = false;
        items = source === "uploads" && !context.library ? currentItems() : [];
        draw();
        for (let i = 0; i < 6; i++) grid.append(el("div", "media-skeleton"));
      }
      try {
        const value = await callTool("get_studio_materials", {
          category: source === "elements" ? elementCategory : "all",
          source:
            context.library === "avatars"
              ? "avatars"
              : context.library === "products" && source === "elements"
                ? "products"
                : source,
          ...(context.library === "avatars"
            ? { avatar_tab: source === "avatars" ? "all" : source }
            : {}),
          ...(origins &&
          source === "uploads" &&
          uploadOrigin === "recast_studio"
            ? { upload_origin: uploadOrigin }
            : {}),
          search,
          page,
          ...(append && nextCursor ? { cursor: nextCursor } : {}),
        });
        if (current !== session || !dialog.open) return;
        items = append
          ? [...items, ...value.items]
          : [
              ...(source === "uploads" && !context.library
                ? currentItems()
                : []),
              ...value.items,
            ];
        busy = false;
        hasMore = Boolean(value.has_more);
        nextCursor = value.next_cursor;
        draw();
        if (source === "generations" && search && hasMore)
          message.textContent =
            "Searching loaded generations. Load more to see additional results.";
      } catch (error) {
        if (current !== session || !dialog.open) return;
        busy = false;
        draw();
        message.textContent = "Could not load media: " + error.message;
        const retry = button("Retry", "", () => load(append));
        message.append(" ", retry);
      }
    }
    function currentItems() {
      const query = byId("material-search").value.trim().toLocaleLowerCase();
      if (origins && getCapabilities().can_browse_materials) return [];
      return unique([...context.items, ...local]).filter(
        (a) => !query || (a.name || "").toLocaleLowerCase().includes(query),
      );
    }
    function showCurrent() {
      session++;
      source = context.library === "avatars" ? "avatars" : "uploads";
      busy = false;
      items = context.library ? [] : currentItems();
      hasMore = false;
      message.textContent = "";
      draw();
    }
    function select(asset) {
      const apply = context.onSelect;
      if (!context.library && !asset.source_task_id && source === "uploads")
        local.push(asset);
      dialog.close();
      apply(asset);
    }
    byId("material-close").onclick = () => dialog.close();
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) {
        const b = dialog.getBoundingClientRect();
        if (
          e.clientX < b.left ||
          e.clientX > b.right ||
          e.clientY < b.top ||
          e.clientY > b.bottom
        )
          dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      session++;
      clearTimeout(searchTimer);
      busy = false;
      detail.replaceChildren();
      context?.trigger?.focus();
    });
    back.onclick = () => {
      message.textContent = "";
      selected = null;
      if (getCapabilities().can_browse_materials) {
        page = 1;
        load();
      } else draw();
    };
    tabs.querySelectorAll("[data-source]").forEach((b) => {
      b.onclick = () => {
        tabs.querySelectorAll("button").forEach((x) => {
          x.setAttribute("aria-pressed", String(x === b));
        });
        clearTimeout(searchTimer);
        selected = null;
        source = b.dataset.source;
        page = 1;
        if (getCapabilities().can_browse_materials) load();
        else showCurrent();
      };
    });
    origins?.querySelectorAll("[data-origin]").forEach((tab) => {
      tab.onclick = () => {
        if (uploadOrigin === tab.dataset.origin) return;
        uploadOrigin = tab.dataset.origin;
        selected = null;
        clearTimeout(searchTimer);
        page = 1;
        load();
      };
    });
    categories.querySelectorAll("[data-category]").forEach((tab) => {
      tab.onclick = () => {
        if (elementCategory === tab.dataset.category) return;
        clearTimeout(searchTimer);
        elementCategory = tab.dataset.category;
        page = 1;
        load();
      };
    });
    byId("material-search").oninput = () => {
      session++;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        page = 1;
        if (getCapabilities().can_browse_materials) load();
        else showCurrent();
      }, 250);
    };
    more.onclick = () => {
      page++;
      load(true);
    };
    use.onclick = () => {
      if (previewingCurrent) back.click();
      else if (selected) select(selected);
    };
    if (linkFooter)
      byId("material-use-link").onclick = () => {
        const input = byId("material-url"),
          url = input.value.trim();
        if (!safe(url)) {
          input.setCustomValidity("Enter a valid HTTPS Image URL");
          input.reportValidity();
          return;
        }
        setDetail({
          name: new URL(url).pathname.split("/").pop() || "Reference image",
          url,
        });
      };
    if (linkFooter)
      byId("material-url").oninput = (e) => e.target.setCustomValidity("");
    if (file)
      file.onchange = async () => {
        const f = file.files[0];
        file.value = "";
        if (!f || context.library || !getCapabilities().can_upload) return;
        if (
          !["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
          f.size > 8 * 1024 * 1024
        ) {
          message.textContent = "Select a JPG, PNG or WebP image up to 8 MiB.";
          return;
        }
        const current = ++session;
        busy = true;
        draw();
        try {
          message.textContent = "Uploading " + f.name + "…";
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () => reject(Error("Could not read the file"));
            reader.readAsDataURL(f);
          });
          const value = await callTool("upload_studio_material", {
            name: f.name,
            mime: f.type,
            ...(origins ? { upload_origin: "recast_studio" } : {}),
            base64,
          });
          if (current !== session || !dialog.open) return;
          if (!safe(value.material?.url))
            throw Error("No usable media URL was returned");
          busy = false;
          local.push(value.material);
          setDetail(value.material);
        } catch (error) {
          if (current === session && dialog.open) {
            busy = false;
            draw();
            message.textContent = "Upload failed: " + error.message;
          }
        }
      };
    return {
      open(options) {
        context = options;
        uploadOrigin = "recast_studio";
        const avatars = options.library === "avatars";
        for (const tab of tabs.querySelectorAll("[data-avatar-tab]"))
          tab.hidden = !avatars;
        tabs.querySelector('[data-source="uploads"]').hidden = avatars;
        elementCategory = "product";
        tabs.querySelector('[data-source="elements"]').hidden =
          (!options.elements && options.library !== "products") ||
          !getCapabilities().can_browse_materials;
        selected = null;
        if (linkFooter) {
          byId("material-url").value = "";
          byId("material-url").setCustomValidity("");
        }
        byId("material-search").value = "";
        tabs.querySelector('[data-source="generations"]').hidden =
          avatars || !getCapabilities().can_browse_materials;
        showCurrent();
        tabs.querySelectorAll("button").forEach((b) => {
          b.setAttribute("aria-pressed", String(b.dataset.source === source));
        });
        dialog.showModal();
        if (safe(options.previewAsset?.url)) {
          setDetail(options.previewAsset, true);
        } else if (getCapabilities().can_browse_materials) {
          page = 1;
          load();
        }
      },
      close() {
        if (dialog.open) dialog.close();
      },
    };
  }
  // Ask the host to display one result card for a confirmed submission.
  // Polling, rehydrating a card and refreshing an existing quote stay read-only.
  const notifiedTasks = new Map();
  function taskFollowUp(request, supportsTextMessages) {
    return async (statusTool, taskId, manual = false) => {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(taskId)) return false;
      const nativeSend = window.openai?.sendFollowUpMessage;
      if (typeof nativeSend !== "function" && !supportsTextMessages())
        return false;
      const key = `${statusTool}:${taskId}`;
      if (notifiedTasks.has(key)) return notifiedTasks.get(key);
      const text = `Open the Soldy result card for task ${taskId}. Call ${statusTool} once with this task_id. The card tracks progress. Do not wait, poll in chat, or generate again.`;
      const delivery = (async () => {
        if (statusTool === "open_marketing_result" && !manual)
          await new Promise((resolve) => setTimeout(resolve, 3000));
        const delays = [500, 1500, 3000];
        for (let attempt = 0; ; attempt++) {
          try {
            const result =
              typeof nativeSend === "function"
                ? await nativeSend.call(window.openai, { prompt: text })
                : await request("ui/message", {
                    role: "user",
                    content: [{ type: "text", text }],
                  });
            return !result?.isError;
          } catch (error) {
            // Only this explicit rejection guarantees no turn started.
            if (
              error?.code !== -32601 ||
              error.message !==
                "MCP app messages require an available composer" ||
              attempt >= delays.length
            )
              return false;
            await new Promise((resolve) =>
              setTimeout(resolve, delays[attempt]),
            );
          }
        }
      })();
      notifiedTasks.set(key, delivery);
      const sent = await delivery;
      if (!sent) notifiedTasks.delete(key);
      return sent;
    };
  }
  function generation({
    form,
    status,
    read,
    validate,
    sync,
    callTool,
    tools,
    canGenerate,
    followUp,
    initialTask,
  }) {
    const action = byId("generate"),
      note = byId("credit-note");
    let revision = 0,
      quote,
      timer,
      locked = false,
      disposed = false,
      balanceBlocked = false,
      submittedConfig = initialTask ? JSON.stringify(read()) : undefined;
    function setAction(credits, state = "idle", free = false) {
      const amount = free
        ? "Free"
        : Number.isFinite(credits) && credits > 0
          ? String(credits)
          : "";
      action.querySelector(".generate-cost").textContent = amount;
      action.dataset.state = state;
      action.setAttribute(
        "aria-label",
        state === "retry"
          ? "Retry estimate"
          : amount
            ? free
              ? "Free, Generate"
              : `${amount} credits, Generate`
            : "Generate",
      );
      action.setAttribute("aria-busy", String(state === "busy"));
    }
    const lockedControls = new Set();
    const setLocked = (value) => {
      locked = value;
      for (const editor of form.querySelectorAll("[data-lock-on-submit]"))
        editor.inert = value;
      if (value) {
        form.querySelectorAll("input,textarea,select,button").forEach((n) => {
          if (n !== action && !n.disabled) {
            lockedControls.add(n);
            n.disabled = true;
          }
        });
      } else {
        for (const n of lockedControls) n.disabled = false;
        lockedControls.clear();
      }
    };
    const context = async (value) => {
      try {
        await sync(value);
      } catch {
        if (!disposed && !value.task)
          status.textContent =
            "Your settings are available in this card. Chat sync is currently unavailable.";
      }
    };
    function submitted(task, openResult) {
      quote = null;
      clearTimeout(timer);

      setLocked(false);
      submittedConfig = JSON.stringify(read());
      setAction();
      action.disabled = true;
      note.textContent = "";
      const receipt = `Submitted · ${task.task_id}`;
      status.textContent = receipt;
      void context({ task });
      if (openResult) {
        Promise.resolve(followUp(tools.status, task.task_id))
          .catch(() => false)
          .then((sent) => {
            if (!sent && !disposed && status.textContent === receipt) {
              status.textContent = `${receipt}. Chat handoff was not accepted. `;
              const retry = button("Show result in chat", "", async () => {
                retry.disabled = true;
                const delivered = await followUp(
                  tools.status,
                  task.task_id,
                  true,
                ).catch(() => false);
                if (delivered) status.textContent = receipt;
                else {
                  retry.disabled = false;
                  retry.title =
                    "This client could not send the message. Ask in chat to show this task.";
                }
              });
              status.append(retry);
            }
          });
      }
    }
    function blockBalance(value, credits = value.credits) {
      balanceBlocked = true;
      quote = null;
      setAction(credits);
      action.disabled = true;
      showCreditNotice(note, value);
    }
    function recheckBalance() {
      if (balanceBlocked && !document.hidden) refresh();
    }
    function showCreditNotice(target, value) {
      const message =
        Number.isFinite(value.credits) &&
        Number.isFinite(value.available_credits)
          ? `Not enough credits. Required: ${value.credits}. Available: ${value.available_credits}.`
          : "Not enough credits to generate.";
      target.textContent = message + " Contact your organization owner.";
    }
    // A message explains an error; true silently blocks an incomplete form.
    function validationMessage(issue) {
      return typeof issue === "string" ? issue : "";
    }
    async function calculate(current) {
      if (disposed || locked || current !== revision) return;
      const missing = validate();
      if (missing || !canGenerate()) {
        action.disabled = true;
        setAction();
        note.textContent = missing
          ? validationMessage(missing)
          : "Generation is unavailable on this connection";
        return;
      }
      action.disabled = true;
      setAction(null, "loading");
      note.textContent = "";
      try {
        const value = await callTool(tools.quote, tools.quoteArgs(read()));
        if (current !== revision || disposed) return;
        if (
          value.status === "free_trial_unavailable" &&
          value.submitted === false
        ) {
          setAction(null, "retry");
          action.disabled = false;
          note.textContent = value.message;
          await context({ estimate: value });
          return;
        }
        if (value.task_id) {
          submitted(value, false);
          return;
        }
        if (
          value.status === "insufficient_credits" &&
          value.submitted === false
        ) {
          status.textContent = "";
          blockBalance(value);
          await context({ estimate: value });
          return;
        }
        if (
          value.status === "estimate_only" &&
          value.submitted === false &&
          Number.isFinite(value.credits)
        ) {
          quote = null;
          setAction(value.credits, "idle", value.use_free_trial === true);
          action.disabled = true;
          note.textContent = value.missing_input;
          await context({ estimate: value });
          return;
        }
        if (!Number.isFinite(value.credits) || value.credits < 0)
          throw Error("No valid estimate was returned");
        if (
          !(value.use_free_trial === true && value.credits === 0) &&
          !Number.isFinite(value.available_credits)
        )
          throw Error(
            "Could not verify the available credits. Retry the estimate.",
          );
        if (value.credits > 0 && value.available_credits < value.credits) {
          blockBalance(value);
          return;
        }
        quote = value;
        setAction(value.credits, "idle", value.use_free_trial === true);
        action.disabled = false;
        note.textContent = "";
        await context({ quote: value });
        if (current !== revision || disposed) return;
      } catch (error) {
        if (current === revision && !disposed) {
          setAction(null, "retry");
          action.disabled = false;
          note.textContent = error.message;
        }
      }
    }
    function refresh() {
      if (locked || disposed) return;
      if (submittedConfig === JSON.stringify(read())) {
        if (initialTask) {
          submitted(initialTask, false);
          initialTask = undefined;
        }
        return;
      }
      if (submittedConfig) status.textContent = "";
      submittedConfig = undefined;
      balanceBlocked = false;
      quote = null;
      clearTimeout(timer);

      const current = ++revision;
      action.disabled = true;
      const missing = validate();
      setAction(null, missing || !canGenerate() ? "idle" : "loading");
      note.textContent = validationMessage(missing);
      timer = setTimeout(() => {
        context({});
        calculate(current);
      }, 350);
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (locked || disposed || submittedConfig || balanceBlocked) return;
      if (!quote) {
        refresh();
        return;
      }
      if (validate() || !form.reportValidity()) {
        refresh();
        return;
      }
      const accepted = quote;
      const config = read();
      const args = tools.submitArgs
        ? tools.submitArgs(config)
        : tools.quoteArgs(config);
      clearTimeout(timer);
      revision++;
      setLocked(true);
      action.disabled = true;
      setAction(accepted.credits, "busy");
      status.textContent = "";
      await context({
        quote: accepted,
        submission: { request_id: args.request_id, status: "submitting" },
      });
      try {
        const task = await callTool(tools.submit, args);
        if (disposed) return;
        if (
          task.status === "insufficient_credits" &&
          task.submitted === false
        ) {
          setLocked(false);
          blockBalance(task, task.credits ?? accepted.credits);
          await context({
            submission: {
              request_id: args.request_id,
              status: task.status,
              submitted: false,
            },
          });
          return;
        }
        if (
          (task.status === "permission_denied" ||
            task.status === "free_trial_unavailable") &&
          task.submitted === false
        ) {
          setLocked(false);
          quote = null;
          setAction();
          status.textContent = task.message;
          await context({
            submission: { status: task.status, submitted: false },
          });
          return;
        }
        if (!task.task_id) throw Error("No task ID was returned");
        submitted(task, true);
      } catch {
        if (disposed) return;
        status.textContent =
          "Could not confirm submission. Check your Soldy task history before trying again.";
        setAction();
        action.disabled = true;
        await context({
          submission: { request_id: args.request_id, status: "unknown" },
        });
      }
    };
    form.addEventListener("input", refresh);
    window.addEventListener("focus", recheckBalance);
    document.addEventListener("visibilitychange", recheckBalance);
    return {
      refresh,
      dispose() {
        disposed = true;
        action.removeAttribute("aria-busy");
        form.removeEventListener("input", refresh);
        window.removeEventListener("focus", recheckBalance);
        document.removeEventListener("visibilitychange", recheckBalance);
        clearTimeout(timer);
      },
      get locked() {
        return locked;
      },
    };
  }
  function ratioIcon(ratio) {
    const [width, height] = (ratio === "adaptive" ? "16:9" : ratio)
      .split(":")
      .map(Number);
    const icon = el("span", "ratio-icon");
    icon.setAttribute("aria-hidden", "true");
    if (width > 0 && height > 0) {
      const scale = 14 / Math.max(width, height);
      icon.style.setProperty(
        "--ratio-icon-width",
        `${Math.max(5, width * scale)}px`,
      );
      icon.style.setProperty(
        "--ratio-icon-height",
        `${Math.max(5, height * scale)}px`,
      );
    }
    return icon;
  }
  function settingsMenus(bar) {
    let active;

    function align() {
      if (!active) return;
      const { trigger, panel } = active;
      const button = trigger.getBoundingClientRect();
      const toolbar = bar.getBoundingClientRect();
      const gap = 6;
      const above = button.top - gap * 2;
      const below = window.innerHeight - button.bottom - gap * 2;
      panel.style.removeProperty("--setting-menu-space");
      const opensAbove = below < panel.offsetHeight && above > below;
      panel.style.setProperty(
        "--setting-menu-space",
        `${Math.max(0, opensAbove ? above : below)}px`,
      );
      panel.style.left = `${Math.max(0, Math.min(button.left - toolbar.left, bar.clientWidth - panel.offsetWidth))}px`;
      panel.style.top = `${opensAbove ? button.top - toolbar.top - panel.offsetHeight - gap : button.bottom - toolbar.top + gap}px`;
    }

    function close(restoreFocus = false) {
      if (!active) return;
      const { trigger, panel } = active;
      active = undefined;
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    window.addEventListener("resize", align);
    document.addEventListener("pointerdown", (event) => {
      if (active && !active.root.contains(event.target)) close();
    });

    function connect(root, trigger, panel, prepare, focusControl) {
      const menu = { root, trigger, panel };
      const options = () =>
        Array.from(panel.querySelectorAll('[role="option"]'));
      function open() {
        if (trigger.disabled) return;
        close();
        prepare?.();
        const first =
          focusControl ||
          panel.querySelector('[aria-selected="true"]') ||
          options()[0];
        if (!first) return;
        active = menu;
        panel.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        align();
        first.focus();
      }
      trigger.onclick = () => {
        if (active === menu) close();
        else open();
      };
      root.addEventListener("focusout", (event) => {
        if (
          active === menu &&
          event.relatedTarget &&
          !root.contains(event.relatedTarget)
        )
          close();
      });
      root.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && active === menu) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
          return;
        }
        if (focusControl && active === menu) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (active !== menu) return open();
          const items = options();
          const index = items.indexOf(document.activeElement);
          items[
            Math.max(
              0,
              Math.min(
                items.length - 1,
                index + (event.key === "ArrowDown" ? 1 : -1),
              ),
            )
          ].focus();
        } else if (
          active === menu &&
          (event.key === "Home" || event.key === "End")
        ) {
          event.preventDefault();
          options()
            .at(event.key === "Home" ? 0 : -1)
            ?.focus();
        }
      });
    }

    function option(label, selected, choose) {
      const item = button("", "setting-option", () => {
        close(true);
        choose();
      });
      item.tabIndex = -1;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(selected));
      const mark = el("span", "setting-check", selected ? "✓" : "");
      mark.setAttribute("aria-hidden", "true");
      item.append(label, mark);
      return item;
    }

    function bindSelect(select, getIcon) {
      const label = select.getAttribute("aria-label");
      const root = select.parentElement;
      const trigger = button("", "setting-trigger");
      const value = el("span", "setting-value");
      const panel = el("div", "setting-menu");
      panel.id = `setting-${select.name}-menu`;
      panel.hidden = true;
      panel.setAttribute("role", "listbox");
      panel.setAttribute("aria-label", label);
      trigger.setAttribute("aria-controls", panel.id);
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      if (select.hasAttribute("aria-describedby"))
        trigger.setAttribute(
          "aria-describedby",
          select.getAttribute("aria-describedby"),
        );
      trigger.append(value);
      root.append(trigger, panel);
      select.hidden = true;
      const update = () => {
        const selection = select.selectedOptions[0]?.label || "";
        trigger.setAttribute("aria-label", `${label} ${selection}`.trim());
        value.replaceChildren();
        if (getIcon) value.append(getIcon(select.value));
        value.append(selection);
      };
      select.addEventListener("input", update);
      connect(root, trigger, panel, () => {
        panel.replaceChildren(
          ...Array.from(select.options, (entry) => {
            const text = el("span", "setting-value", entry.label);
            if (getIcon) text.prepend(getIcon(entry.value));
            const choice = option(text, entry.selected, () => {
              if (select.value === entry.value) return;
              select.value = entry.value;
              select.dispatchEvent(new Event("input", { bubbles: true }));
              select.dispatchEvent(new Event("change", { bubbles: true }));
            });
            choice.disabled = entry.disabled;
            return choice;
          }),
        );
      });
      return update;
    }

    return { bindSelect, connect, option, close };
  }

  return {
    el,
    button,
    image,
    tile,
    picker,
    generation,
    taskFollowUp,
    settingsMenus,
    ratioIcon,
    safe,
  };
})();

// Shared by the Marketing and Recast MCP resources.
// biome-ignore lint/correctness/noUnusedVariables: called by both assembled resources
function createTemplateBrowser({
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

function createMaterialMentionPicker(
  prompt,
  list,
  triggerAtCaret,
  emptyMessage,
) {
  let options = [];
  let active = 0;

  function close() {
    list.hidden = true;
    prompt.removeAttribute("aria-activedescendant");
  }

  function highlight(index) {
    active = index;
    for (const [i, row] of Array.from(list.children).entries())
      row.setAttribute("aria-selected", String(i === index));
    const selected = list.children[index];
    prompt.setAttribute("aria-activedescendant", selected.id);
  }

  function use(image) {
    const current = triggerAtCaret();
    if (current) current.insert(image);
    close();
  }

  function render() {
    const trigger = triggerAtCaret();
    if (!trigger) return close();
    const normalize = (value) => value.toLowerCase().replace(/\s/g, "");
    const query = normalize(trigger.query);
    options = trigger.options.filter(
      (image) =>
        normalize(image.reference_key).includes(query) ||
        normalize(image.name || "").includes(query),
    );
    if (!options.length) {
      list.replaceChildren(
        StudioUI.el(
          "div",
          "mention-empty",
          trigger.options.length ? "No matching media" : emptyMessage,
        ),
      );
      prompt.removeAttribute("aria-activedescendant");
      list.hidden = false;
      return;
    }
    list.replaceChildren(
      ...options.map((image, index) => {
        const row = StudioUI.el("div", "mention-option");
        row.id = `${list.id}-${index}`;
        row.setAttribute("role", "option");
        const thumbnail = StudioUI.image(image);
        thumbnail.setAttribute("aria-hidden", "true");
        row.append(
          thumbnail,
          StudioUI.el("span", "", `@${image.reference_key}`),
          StudioUI.el(
            "span",
            "mention-option-name",
            image.name === image.reference_key ? "" : image.name,
          ),
        );
        row.addEventListener("mousedown", (event) => event.preventDefault());
        row.onclick = () => use(image);
        return row;
      }),
    );
    list.hidden = false;
    highlight(0);
  }

  prompt.addEventListener("input", (event) => {
    if (event.isComposing) close();
    else render();
  });
  prompt.addEventListener("compositionend", render);
  prompt.addEventListener("click", render);
  prompt.addEventListener("blur", close);
  prompt.addEventListener("keydown", (event) => {
    if (list.hidden || event.isComposing) return;
    if (options.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight((active + step + options.length) % options.length);
      list.children[active].scrollIntoView({ block: "nearest" });
    } else if (options.length && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      use(options[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      close();
    }
  });
  return { close };
}
