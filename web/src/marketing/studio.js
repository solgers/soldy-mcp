(() => {
  const byId = (id) => document.getElementById(id),
    form = byId("form"),
    fields = form.elements,
    status = byId("status"),
    durationNote = byId("duration-note"),
    hookNote = byId("hook-note");
  let output,
    state,
    capabilities = {},
    origin,
    sequence = 0,
    controller,
    entryViewId,
    durationRange,
    syncing = Promise.resolve();
  const editor = byId("prompt-editor");
  editor.dataset.placeholder = fields.ad_prompt.placeholder;
  const promptEditor = createMarketingPrompt(editor, fields.ad_prompt);
  const calls = new Map();
  const displayedViews = new Set();
  // Only the local development card emits this trace. Never log form data or tool payloads.
  const traceFrame = document.documentElement.hasAttribute(
    "data-navigation-trace",
  )
    ? crypto.randomUUID()
    : null;
  function trace(event, view) {
    if (!traceFrame) return;
    console.warn(
      "[soldy-navigation]",
      JSON.stringify({
        frame: traceFrame,
        event,
        current: output?.view_id,
        incoming: view?.view_id,
        mode: view?.mode,
      }),
    );
  }
  trace("mount");
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence,
        timer = setTimeout(() => {
          calls.delete(id);
          reject(Error("The client did not respond"));
        }, 60000);
      calls.set(id, { resolve, reject, timer });
      window.parent.postMessage(
        { jsonrpc: "2.0", id, method, params },
        origin && origin !== "null" ? origin : "*",
      );
    });
  }
  function notify(method, params) {
    window.parent.postMessage(
      { jsonrpc: "2.0", method, params },
      origin && origin !== "null" ? origin : "*",
    );
  }
  const canCall = () =>
    Boolean(capabilities.serverTools || window.openai?.callTool);
  async function tool(name, args) {
    if (name === "get_marketing_quote" && args.configuration)
      args = { ...args, draft: args.configuration };
    const result = capabilities.serverTools
      ? await rpc("tools/call", { name, arguments: args })
      : await window.openai.callTool(name, args);
    if (result.isError)
      throw Error(
        result.content?.find((x) => x.type === "text")?.text ||
          "Tool call failed",
      );
    return (
      result.structuredContent ||
      JSON.parse(result.content.find((x) => x.type === "text").text)
    );
  }
  function combinedPrompt(configuration) {
    return [configuration.shot_plan, configuration.user_request]
      .filter(Boolean)
      .join("\n");
  }
  function read() {
    // Older tool results store two strings. Preserve them until the prompt is edited.
    if (fields.ad_prompt.value !== combinedPrompt(state)) {
      state.shot_plan = fields.ad_prompt.value;
      state.user_request = "";
    }
    state.settings.ratio = fields.ratio.value;
    state.settings.resolution = fields.resolution.value;
    state.settings.duration = Number(fields.duration.value);
    return structuredClone(state);
  }
  function readViewState(entry) {
    const widget = window.openai?.widgetState;
    if (widget?.soldyNavigation?.entryViewId === entry) return widget;
    try {
      return (
        JSON.parse(sessionStorage.getItem("soldy:marketing:" + entry)) || widget
      );
    } catch {
      return widget;
    }
  }
  function saveView(current) {
    const configuration = current.configuration;
    const snapshot = {
      soldyStudio: current,
      soldyNavigation: {
        entryViewId,
        view: output,
        durationRange: output.mode === "marketing" ? durationRange : undefined,
      },
    };
    if (typeof window.openai?.setWidgetState === "function") {
      trace("write:widgetState", output);
      return window.openai.setWidgetState({
        ...window.openai.widgetState,
        ...snapshot,
      });
    }
    // An MCP-only host may remount this iframe after a tool call.
    // Keep editable state and the accepted job ID isolated by the original view.
    try {
      sessionStorage.setItem(
        "soldy:marketing:" + entryViewId,
        JSON.stringify({
          soldyNavigation: snapshot.soldyNavigation,
          soldyStudio: {
            view_id: current.view_id,
            configuration,
            ...(current.task?.job_id
              ? { task: { job_id: current.task.job_id } }
              : {}),
          },
        }),
      );
    } catch {
      // Sandboxed clients can still navigate in the mounted card.
    }
  }
  function sync(extra) {
    const current = {
      studio: "marketing",
      view_id: output.view_id,
      configuration: read(),
      ...extra,
    };
    const send = async () => {
      if (current.view_id !== output?.view_id) return;
      await saveView(current);
      if (capabilities.updateModelContext) {
        trace("send:model-context", output);
        const r = await rpc("ui/update-model-context", {
          structuredContent: current,
        });
        if (r?.isError) throw Error("Could not sync with chat");
      }
    };
    syncing = syncing.then(send, send);
    return syncing;
  }
  const picker = StudioUI.picker(tool, () => ({
    can_browse_materials: output?.can_browse_materials && canCall(),
  }));
  function changeHook(hook, range) {
    if (controller?.locked) return;
    durationNote.textContent = "";
    hookNote.textContent = "";
    if (hook) state.hook = hook;
    else delete state.hook;
    setDuration(
      range || output.duration_range_without_hook || output.duration_range,
      Number(fields.duration.value),
    );
    updateHook();
    controller.refresh();
  }
  const hooks = createMarketingHooks({
    tool,
    getState: read,
    select: changeHook,
  });
  function updateHook() {
    const button = byId("choose-hook");
    const supported = output.hook_capable === true;
    button.closest(".hook-pill").hidden = !supported && !state.hook;
    const enabled = supported && canCall() && output.can_browse_hooks;
    button.disabled = !enabled || Boolean(controller?.locked);
    const hook = state.hook;
    byId("hook-label").textContent = hook?.name || "Choose hook";
    const action = hook ? `Change hook: ${hook.name}` : "Choose hook";
    button.title = enabled
      ? action
      : "Hooks are unavailable on this connection";
    button.setAttribute("aria-label", action);
    byId("hook-clear").hidden = !hook || Boolean(controller?.locked);
    const hookPrompt = hook?.display_prompt;
    byId("hook-summary").hidden = !hookPrompt;
    byId("hook-prompt").textContent = hookPrompt || "";
  }
  byId("choose-hook").onclick = (event) => {
    if (!controller?.locked) hooks.open(event.currentTarget);
  };
  byId("hook-clear").onclick = () => {
    changeHook();
    byId("choose-hook").focus();
  };
  async function openLink(event, url) {
    if (!capabilities.openLinks && !window.openai?.openExternal) return;
    event.preventDefault();
    try {
      if (capabilities.openLinks) await rpc("ui/open-link", { url });
      else await window.openai.openExternal({ href: url });
    } catch {
      status.textContent = "Could not open the link. Try again.";
    }
  }
  async function navigate(name, args, prepared) {
    const from = output.view_id;
    const entry = entryViewId;
    trace("click:" + name);
    const next = prepared || (await tool(name, args));
    trace("result:" + name, next);
    // A new host request can supersede a click while its tool is running.
    if (output.view_id !== from && output.view_id !== next.view_id) return;
    entryViewId = entry;
    // The click owns the editable inputs. The tool owns resolved template,
    // Hook compatibility, allowed settings and pricing capabilities.
    if (
      name === "open_marketing_studio" &&
      next.mode === "marketing" &&
      next.configuration?.marketing_template_id === args.marketing_template_id
    ) {
      const returned = next.configuration;
      const inputs = {};
      for (const key of [
        "products",
        "presenters",
        "user_request",
        "shot_plan",
      ]) {
        if (
          args[key] !== undefined &&
          JSON.stringify(returned[key]) !== JSON.stringify(args[key])
        ) {
          inputs[key] = args[key];
        }
      }
      next.configuration = { ...returned, ...inputs };
      // A notification can render this result before the RPC reply. Only
      // correct unchanged fields of that exact view; preserve intervening edits.
      if (output.view_id === next.view_id && state) {
        const unchanged = Object.entries(inputs).filter(
          ([key]) =>
            JSON.stringify(state[key]) === JSON.stringify(returned[key]),
        );
        if (unchanged.length) {
          Object.assign(state, Object.fromEntries(unchanged));
          fields.ad_prompt.value = combinedPrompt(state);
          drawMaterials();
          controller?.refresh();
        }
      }
    }
    if (next.view_id !== output.view_id) render(next);
    const current = {
      studio: "marketing",
      view_id: output.view_id,
      configuration:
        output.mode === "marketing" ? read() : output.configuration,
    };
    const persist = () =>
      current.view_id === output?.view_id && saveView(current);
    syncing = syncing.then(persist, persist);
    await syncing;
  }
  const galleryOptions = { navigate, canCall, status, openLink, tool };
  const presets = createMarketingPresets(galleryOptions);
  const hookPresets = createHookPresets(galleryOptions);
  byId("change-preset").onclick = async () => {
    if (controller?.locked) return;
    const button = byId("change-preset");
    button.disabled = true;
    try {
      const { marketing_template_id, module, template_name, ...configuration } =
        read();
      // Carry user edits, not unchanged defaults belonging to the old showcase.
      for (const path of output.inherited_fields || []) {
        const [key, nested] = path.split(".");
        const currentValue = nested
          ? configuration[key]?.[nested]
          : configuration[key];
        const initialValue = nested
          ? output.configuration[key]?.[nested]
          : output.configuration[key];
        if (JSON.stringify(currentValue) !== JSON.stringify(initialValue))
          continue;
        if (nested) {
          configuration[key] = { ...configuration[key] };
          delete configuration[key][nested];
        } else delete configuration[key];
      }
      const args = {
        ...configuration,
        available_presenters: output.available_presenters || [],
        selected_template_id: marketing_template_id,
        duration_policy: output.duration_policy,
      };
      await navigate(
        "open_marketing_presets",
        args,
        presets.reopen(entryViewId, args),
      );
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  function drawMaterials() {
    promptEditor.render(state);
    const groups = byId("groups");
    groups.replaceChildren();
    for (const [key, label, required] of [
      ["products", "Product", true],
      ["presenters", "Avatar", output.requires_avatar],
    ]) {
      const group = StudioUI.el("div", "material-group"),
        strip = StudioUI.el("div", "material-strip");
      group.append(
        StudioUI.el(
          "label",
          "",
          label + (required ? " · Required" : " · Optional"),
        ),
        strip,
      );
      const values = state[key];
      function choose(trigger, previewAsset) {
        if (controller?.locked) return;
        picker.open({
          label,
          library: key === "products" ? "products" : "avatars",
          category: key === "products" ? "product" : "avatar",
          trigger,
          previewAsset,
          items: [
            ...values,
            ...(key === "presenters" ? output.available_presenters || [] : []),
          ],
          onSelect(asset) {
            promptEditor.updateSlot(label, asset);
            state[key] = [asset];
            drawMaterials();
            controller.refresh();
          },
        });
      }
      const asset = values[0];
      if (asset) {
        let node;
        node = StudioUI.tile(
          asset,
          label,
          () => choose(node.querySelector("button"), asset),
          () => {
            promptEditor.updateSlot(label, null);
            state[key] = [];
            drawMaterials();
            controller.refresh();
          },
        );
        const caption = node.querySelector(".material-name");
        if (caption) caption.textContent = label;
        node.querySelector("button").title = asset.name || label;
        strip.append(node);
      } else {
        let node;
        node = StudioUI.tile(null, label, () =>
          choose(node.querySelector("button")),
        );
        strip.append(node);
      }
      groups.append(group);
    }
  }
  const settingMenus = StudioUI.settingsMenus(byId("settings-bar"));
  const updateSelects = new Map([
    [fields.ratio, settingMenus.bindSelect(fields.ratio, StudioUI.ratioIcon)],
    [fields.resolution, settingMenus.bindSelect(fields.resolution)],
  ]);
  function fillSelect(select, values, chosen) {
    select.replaceChildren(
      ...[...new Set([...values, chosen])].map(
        (value) => new Option(value === "adaptive" ? "Adaptive" : value, value),
      ),
    );
    select.value = chosen;
    updateSelects.get(select)();
  }
  const modelTrigger = byId("choose-model"),
    modelMenu = byId("model-menu");
  settingMenus.connect(
    byId("model-picker"),
    modelTrigger,
    modelMenu,
    renderModelPicker,
  );
  function renderModelPicker() {
    const models = output.models || [];
    const active = models.find((m) => m.value === state.settings.model);
    byId("model").textContent = active?.name || state.settings.model;
    modelTrigger.disabled = models.length < 2;
    modelTrigger.title = "Select model";
    byId("model-options").replaceChildren(
      ...models.map((m) => {
        const selected = active?.value === m.value;
        const copy = StudioUI.el("span", "model-copy");
        copy.append(
          StudioUI.el("strong", "", m.name),
          StudioUI.el(
            "small",
            "",
            `Up to ${m.resolutions.at(-1)} · ${durationRange.minSeconds}–${durationRange.maxSeconds} s`,
          ),
        );
        return settingMenus.option(copy, selected, () => {
          if (controller?.locked) return;
          state.settings.model = m.value;
          const resolution = fields.resolution.value;
          fillSelect(
            fields.resolution,
            m.resolutions,
            m.resolutions.includes(resolution) ? resolution : "720p",
          );
          state.settings.resolution = fields.resolution.value;
          renderModelPicker();
          controller?.refresh();
        });
      }),
    );
  }
  const durationTrigger = byId("choose-duration");
  settingMenus.connect(
    byId("duration-picker"),
    durationTrigger,
    byId("duration-menu"),
    undefined,
    fields.duration,
  );
  function renderDuration() {
    const value = `${fields.duration.value} s`;
    const min = Number(fields.duration.min);
    const max = Number(fields.duration.max);
    const progress =
      max > min ? (fields.duration.valueAsNumber - min) / (max - min) : 0;
    byId("duration-label").textContent = value;
    byId("duration-value").textContent = value;
    durationTrigger.setAttribute("aria-label", `Duration ${value}`);
    fields.duration.setAttribute("aria-valuetext", value);
    fields.duration.style.setProperty(
      "--duration-progress",
      `${progress * 100}%`,
    );
  }
  function setDuration(range, requested) {
    durationRange = range;
    fields.duration.min = String(Math.ceil(range.minSeconds));
    fields.duration.max = String(Math.floor(range.maxSeconds));
    fields.duration.value = String(requested);
    renderDuration();
  }
  fields.duration.addEventListener("input", () => {
    durationNote.textContent = "";
    renderDuration();
  });
  function receive(next, source) {
    trace(source, next);
    if (!next?.view_id) return;
    if (displayedViews.has(next.view_id)) {
      trace("ignore:seen", next);
      return;
    }
    const saved = readViewState(next.view_id)?.soldyNavigation;
    const restore =
      !output && saved?.entryViewId === next.view_id && saved.view?.view_id;
    entryViewId = next.view_id;
    if (restore) {
      displayedViews.add(entryViewId);
      trace("restore", saved.view);
      render(saved.view, saved.durationRange);
    } else render(next);
  }
  function render(next, restoredRange) {
    if (!next?.view_id || next.view_id === output?.view_id) return;
    trace("render", next);
    displayedViews.add(next.view_id);
    controller?.dispose();
    controller = undefined;
    picker.close();
    hooks.close();
    settingMenus.close();
    output = next;
    byId("loading").hidden = true;
    status.textContent = "";
    // Keep the mounted template grid alive while its section is hidden.
    hookPresets.pause();
    byId("hook-presets").hidden = true;
    byId("studio-label").textContent = "Marketing / ";
    if (next.mode === "hook-presets") {
      byId("studio").hidden = true;
      byId("presets").hidden = true;
      byId("hook-presets").hidden = false;
      byId("change-preset").hidden = true;
      byId("studio-label").textContent = "Hooks / ";
      byId("preset-name").textContent = "Ad hooks";
      byId("preview").querySelector("video").pause();
      hookPresets.render(next);
      return;
    }
    if (next.mode === "marketing-presets") {
      byId("studio").hidden = true;
      byId("presets").hidden = false;
      byId("change-preset").hidden = true;
      byId("preset-name").textContent = "Ad templates";
      byId("preview").querySelector("video").pause();
      presets.render(next, entryViewId);
      return;
    }
    byId("presets").hidden = true;
    byId("change-preset").hidden = !canCall();
    const stored = readViewState(entryViewId)?.soldyStudio;
    const saved = stored?.view_id === next.view_id ? stored : undefined;
    state = structuredClone(
      saved
        ? saved.configuration || saved.draft
        : next.configuration || next.draft,
    );
    byId("loading").hidden = true;
    byId("studio").hidden = false;
    status.textContent = "";
    byId("preset-name").textContent = state.template_name;
    const preview = byId("preview"),
      video = preview.querySelector("video"),
      img = preview.querySelector("img");
    video.pause();
    video.removeAttribute("src");
    video.removeAttribute("poster");
    img.removeAttribute("src");
    const hasPreview = StudioUI.safe(next.preview_url),
      still = /\.(png|jpe?g|webp)(?:$|\?)/i.test(next.preview_url || "");
    preview.querySelector(".preview-empty").hidden = hasPreview;
    video.hidden = !hasPreview || still;
    img.hidden = !hasPreview || !still;
    if (hasPreview) {
      if (still) img.src = next.preview_url;
      else {
        video.src = next.preview_url;
        if (StudioUI.safe(next.poster_url)) video.poster = next.poster_url;
      }
    }
    fields.ad_prompt.value = combinedPrompt(state);
    fillSelect(fields.ratio, next.ratios, state.settings.ratio);
    fillSelect(
      fields.resolution,
      next.models?.find((m) => m.value === state.settings.model)?.resolutions ||
        next.resolutions,
      state.settings.resolution,
    );
    setDuration(restoredRange || next.duration_range, state.settings.duration);
    const hookMismatch = () =>
      next.hook_preset_mismatch &&
      state.hook?.id === next.configuration.hook?.id;
    hookNote.textContent = hookMismatch()
      ? "Choose another template or change or clear the hook to generate."
      : "";
    const adjustment = next.duration_adjustment;
    durationNote.textContent =
      adjustment &&
      Number(fields.duration.value) === adjustment.adjusted_seconds &&
      state.hook?.id === next.configuration?.hook?.id
        ? `Duration adjusted from ${adjustment.requested_seconds} s to ${adjustment.adjusted_seconds} s to fit the ${state.hook ? "template and hook" : "template"} requirements.`
        : "";
    renderModelPicker();
    updateHook();
    drawMaterials();
    // Read pre-upgrade widget state once. Persist only the current receipt.
    const savedJob = saved?.task?.job_id ?? saved?.task?.task_id;
    controller = StudioUI.generation({
      form,
      status,
      read,
      sync,
      followUp: StudioUI.taskFollowUp(rpc, () =>
        Boolean(capabilities.message?.text),
      ),
      initialTask: savedJob ? { job_id: savedJob } : undefined,
      callTool: tool,
      canGenerate: () => next.can_generate && canCall(),
      validate: () => {
        if (hookMismatch()) return true;
        if (state.products.length > 1 || state.presenters.length > 1)
          return "Choose one product and one presenter in the media slots";
        if (
          !state.products.length ||
          (next.requires_avatar && !state.presenters.length) ||
          [...state.products, ...state.presenters].some(
            (asset) => !StudioUI.safe(asset.url),
          )
        )
          return true; // Normal empty slot: keep Generate disabled without an error.
        if (fields.ad_prompt.value.length > fields.ad_prompt.maxLength)
          return "Shorten the ad prompt.";
        return form.checkValidity() ? "" : "Check the generation settings";
      },
      tools: {
        quote: "get_marketing_quote",
        quoteArgs: (configuration) => ({ configuration }),
        submit: "create_marketing_video",
        status: "open_marketing_result",
      },
    });
    controller.refresh();
    if (!next.configuration && next.draft) {
      byId("change-preset").hidden = true;
      status.textContent =
        "You can edit media here. To access templates and hooks, reload the Soldy connection.";
    }
  }
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || (origin && origin !== event.origin))
      return;
    const m = event.data;
    if (m?.jsonrpc !== "2.0") return;
    if (m.method === "ui/notifications/tool-result") {
      if (m.params?.isError)
        status.textContent = "Could not load studio settings";
      else receive(m.params?.structuredContent, m.method);
      return;
    }
    if (m.method === "ui/resource-teardown") {
      trace(m.method);
      presets.pause();
      hookPresets.pause();
      controller?.dispose();
      picker.close();
      hooks.close();
      settingMenus.close();
      document.querySelectorAll("video").forEach((v) => {
        v.pause();
      });
      notify("ui/notifications/size-changed", {
        height: document.body.scrollHeight,
      });
      window.parent.postMessage(
        { jsonrpc: "2.0", id: m.id, result: {} },
        origin || "*",
      );
      return;
    }
    const pending = calls.get(m.id);
    if (!pending) return;
    calls.delete(m.id);
    clearTimeout(pending.timer);
    if (m.error) {
      pending.reject(
        Object.assign(new Error(m.error.message), { code: m.error.code }),
      );
    } else {
      origin = event.origin;
      pending.resolve(m.result);
    }
  });
  window.addEventListener("openai:set_globals", (e) =>
    receive(e.detail?.globals?.toolOutput, "openai:set_globals"),
  );
  if (window.openai?.toolOutput)
    receive(window.openai.toolOutput, "initial:toolOutput");
  rpc("ui/initialize", {
    appInfo: { name: "Soldy Marketing Studio", version: "1.0" },
    appCapabilities: {},
    protocolVersion: "2026-01-26",
  })
    .then((result) => {
      capabilities = result?.hostCapabilities || {};
      presets.fillViewport();
      if (result?.hostContext?.theme)
        document.documentElement.style.colorScheme = result.hostContext.theme;
      notify("ui/notifications/initialized", {});
      if (output?.configuration && output.mode === "marketing")
        byId("change-preset").hidden = !canCall();
      controller?.refresh();
      if (state && output?.mode === "marketing") updateHook();
      new ResizeObserver(() =>
        notify("ui/notifications/size-changed", {
          height: document.body.scrollHeight,
        }),
      ).observe(document.body);
    })
    .catch(() => {
      if (!output) byId("loading").textContent = "Waiting for studio settings";
    });
})();
