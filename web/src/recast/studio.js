const recastImageMention =
  /(?<!\w)@(?:material:\[Image ([1-9]\d*)\]|Image[ \t]*([1-9]\d*)(?!\w))/gi;

function recastMentionKeys(value) {
  return Array.from(
    value.matchAll(recastImageMention),
    ([, canonical, typed]) => `Image ${canonical ?? typed}`,
  );
}

function nextRecastImageKey(reserved) {
  let index = 1;
  while (reserved.has(`Image ${index}`)) index++;
  return `Image ${index}`;
}

function createRecastMentionPicker(prompt, list, getImages) {
  return createMaterialMentionPicker(
    prompt,
    list,
    () => {
      const caret = prompt.selectionEnd;
      if (prompt.selectionStart !== caret) return null;
      const match = prompt.value
        .slice(0, caret)
        .match(/[@＠]([a-z]*[ \t]*\d*)$/i);
      if (!match) return null;
      const start = caret - match[0].length;
      return {
        query: match[1],
        options: getImages().filter((image) => StudioUI.safe(image.url)),
        insert(image) {
          const separator = /\w/.test(prompt.value[start - 1] || "") ? " " : "";
          const text = separator + "@" + image.reference_key + " ";
          if (
            prompt.value.length - (caret - start) + text.length >
            prompt.maxLength
          )
            return;
          prompt.setRangeText(text, start, caret, "end");
          prompt.focus({ preventScroll: true });
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
        },
      };
    },
    "Add a replacement image to mention it.",
  );
}

function createRecastEditor(
  syncConfiguration,
  callTool,
  followUp,
  getCapabilities,
  downloadHost,
) {
  const byId = (id) => document.getElementById(id);
  const picker = byId("picker"),
    editor = byId("editor"),
    layout = byId("recast-layout"),
    form = byId("draft-form"),
    prompt = byId("user-input"),
    source = byId("source"),
    assets = byId("assets"),
    status = byId("status");
  const settings = StudioUI.settingsMenus(byId("recast-settings"));
  const updateRatio = settings.bindSelect(
    form.elements.ratio,
    StudioUI.ratioIcon,
  );
  const updateResolution = settings.bindSelect(form.elements.resolution);

  const freeInput = byId("recast-free");
  function showTrial(trial) {
    byId("recast-free-option").hidden = !trial?.available && !freeInput.checked;
    byId("recast-free-count").textContent = trial?.available
      ? trial.remaining + " Left"
      : "Unavailable";
  }
  function syncTrialResolution() {
    const resolution = form.elements.resolution;
    resolution.querySelector('option[value="1080p"]').disabled =
      freeInput.checked;
    if (freeInput.checked && resolution.value === "1080p")
      resolution.value = "720p";
    updateResolution();
  }
  freeInput.addEventListener("input", syncTrialResolution);
  let item,
    returnFocus,
    keepOriginalBgm,
    model,
    images = [],
    controller;
  const materials = StudioUI.picker(callTool, getCapabilities);
  const mentions = createRecastMentionPicker(
    prompt,
    byId("recast-image-mentions"),
    () => images,
  );
  function readConfiguration() {
    return {
      template_id: item.template_id,
      ...(freeInput.checked ? { use_free_trial: true } : {}),
      images: images.map(({ type, url, reference_key }) => ({
        type: type || "reference",
        url,
        reference_key,
      })),
      user_input: prompt.value.replace(
        recastImageMention,
        (_, canonical, typed) => `@material:[Image ${canonical ?? typed}]`,
      ),
      ratio: form.elements.ratio.value || undefined,
      resolution: form.elements.resolution.value || undefined,
      ...(model ? { model } : {}),
      keep_original_bgm: keepOriginalBgm,
    };
  }
  async function sync(extra) {
    await syncConfiguration(readConfiguration(), item, extra);
  }
  async function callRecastTool(name, args) {
    const value = await callTool(name, args);
    if (
      name === "quote_recast_generation" ||
      value.status === "free_trial_unavailable"
    )
      showTrial(value.free_trial);
    if (
      name === "quote_recast_generation" &&
      value.settings &&
      recastMentionKeys(args.user_input).length
    ) {
      const settings = value.settings;
      const savedImages = settings?.images;
      if (
        settings?.user_input !== args.user_input.trim() ||
        !Array.isArray(savedImages) ||
        !args.images.every(
          (image, index) =>
            savedImages[index]?.reference_key === image.reference_key &&
            savedImages[index]?.url === image.url,
        )
      )
        throw Error(
          "This connection cannot save image references. Reload Soldy MCP and try again.",
        );
    }
    return value;
  }
  const preview = byId("recast-prompt-preview");
  function paintMentions() {
    const keys = new Set(images.map((image) => image.reference_key));
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (const match of prompt.value.matchAll(recastImageMention)) {
      if (!keys.has(`Image ${match[1] ?? match[2]}`)) continue;
      fragment.append(
        prompt.value.slice(start, match.index),
        StudioUI.el("mark", "", match[0]),
      );
      start = match.index + match[0].length;
    }
    fragment.append(prompt.value.slice(start) + "\u200b");
    preview.replaceChildren(fragment);
    preview.scrollTop = prompt.scrollTop;
  }
  prompt.addEventListener("input", paintMentions);
  prompt.addEventListener("scroll", () => {
    preview.scrollTop = prompt.scrollTop;
  });
  function draw() {
    paintMentions();
    assets.replaceChildren();
    function choose(index, trigger) {
      materials.open({
        label: "Replacement media",
        category: "all",
        trigger,
        previewAsset: index === null ? undefined : images[index],
        items: [
          ...images,
          ...(item.recipe?.images || []).map((a, i) => ({
            ...a,
            name: "Sample image " + (i + 1),
          })),
        ],
        onSelect(value) {
          const material = {
            ...value,
            type: index === null ? "reference" : images[index].type,
            reference_key:
              index === null
                ? nextRecastImageKey(
                    new Set([
                      ...images.map((image) => image.reference_key),
                      ...recastMentionKeys(prompt.value),
                    ]),
                  )
                : images[index].reference_key,
          };
          if (index === null) images.push(material);
          else images[index] = material;
          draw();
          controller.refresh();
        },
      });
    }
    images.forEach((asset, i) => {
      let node;
      node = StudioUI.tile(
        asset,
        "Replacement image " + (i + 1),
        () => choose(i, node.querySelector("button")),
        () => {
          const removed = images.splice(i, 1)[0];
          prompt.value = prompt.value.replace(
            recastImageMention,
            (token, canonical, typed) =>
              `Image ${canonical ?? typed}` === removed.reference_key
                ? ""
                : token,
          );
          draw();
          controller.refresh();
        },
      );
      node.append(StudioUI.el("span", "recast-image-key", asset.reference_key));
      assets.append(node);
    });
    if (images.length < 30) {
      let node;
      node = StudioUI.tile(null, "Replacement image", () =>
        choose(null, node.querySelector("button")),
      );
      assets.append(node);
    }
  }
  byId("back").onclick = () => {
    if (controller?.locked) return;
    controller?.dispose();
    materials.close();
    mentions.close();
    settings.close();
    source.pause();
    editor.hidden = true;
    picker.hidden = false;
    status.textContent = "";
    returnFocus?.focus();
  };
  function open(selected, trigger) {
    controller?.dispose();
    materials.close();
    mentions.close();
    returnFocus = trigger;
    // A restored card may resume its saved draft. Change template starts
    // a fresh recreation, even when the same showcase is selected again.
    const stored = item
      ? null
      : window.openai?.widgetState?.soldyRecastConfiguration;
    item = selected;
    const previous = stored?.template_id === item.template_id ? stored : {};
    const recipe = item.recipe || {},
      values = { ...recipe, ...previous };
    const rows = values.images || [];
    const known = new Set(
      rows
        .map((image) => image.reference_key)
        .filter((key) => /^Image [1-9]\d*$/.test(key ?? "")),
    );
    const reserved = new Set(known);
    if (known.size) {
      for (const key of recastMentionKeys(previous.user_input || ""))
        reserved.add(key);
    }
    const assigned = new Set();
    images = rows.map((image, index) => {
      const key = image.reference_key;
      const reference_key =
        known.has(key) && !assigned.has(key)
          ? key
          : nextRecastImageKey(reserved);
      reserved.add(reference_key);
      assigned.add(reference_key);
      return {
        ...image,
        reference_key,
        name: image.name || `Replacement image ${index + 1}`,
      };
    });
    picker.querySelectorAll("video").forEach((v) => {
      v.pause();
    });
    picker.hidden = true;
    editor.hidden = false;
    layout.hidden = false;
    status.textContent = "";
    source.src = item.reference;
    if (item.referencePoster) source.poster = item.referencePoster;
    else source.removeAttribute("poster");
    const seconds =
      (item.durationMs && Math.ceil(item.durationMs / 1000)) ||
      recipe.duration_seconds;
    byId("source-details").textContent = seconds
      ? "Reference video · " + seconds + " s"
      : "Reference video";
    const recipePrompt = (recipe.prompt || "").replace(
      /@\u56fe\u7247([1-9]\d*)/g,
      (marker, ordinal) =>
        images[Number(ordinal) - 1]
          ? "@" + images[Number(ordinal) - 1].reference_key
          : marker,
    );
    prompt.value = (previous.user_input ?? recipePrompt).replace(
      /@material:\[(Image [1-9]\d*)\]/g,
      "@$1",
    );
    form.elements.ratio.value = values.ratio || "";
    form.elements.resolution.value = values.resolution || "";
    freeInput.checked =
      (previous.template_id ? previous : recipe).use_free_trial === true;
    showTrial(getCapabilities().free_trial);
    syncTrialResolution();
    model = values.model;
    keepOriginalBgm = values.keep_original_bgm;
    updateRatio();
    updateResolution();
    draw();
    controller = StudioUI.generation({
      form,
      status,
      read: readConfiguration,
      sync,
      followUp,
      callTool: callRecastTool,
      downloadHost,
      canGenerate: () => getCapabilities().can_generate,
      validate() {
        if (item.restriction) return item.restriction;
        const keys = new Set(
          images
            .filter((image) => StudioUI.safe(image.url))
            .map((image) => image.reference_key),
        );
        if (keys.size < images.length) return "Add the replacement images";
        if (!images.length && !prompt.value.trim())
          return "Add replacement media or describe what to replace";
        return "";
      },
      tools: {
        quote: "quote_recast_generation",
        submitArgs: (configuration) => ({
          ...configuration,
          request_id: crypto.randomUUID(),
        }),
        quoteArgs: (configuration) => configuration,
        submit: "generate_recast_video",
        status: "get_recast_generation",
      },
    });
    controller.refresh();
    byId("draft-title").focus();
  }
  open.refresh = () => controller?.refresh();
  open.dispose = () => {
    controller?.dispose();
    materials.close();
    mentions.close();
    settings.close();
  };
  return open;
}
