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
  let options = [];
  let active = 0;
  let start = 0;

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
    const end = prompt.selectionEnd;
    const text = `@${image.reference_key} `;
    if (prompt.value.length - (end - start) + text.length > prompt.maxLength)
      return close();
    prompt.setRangeText(text, start, end, "end");
    prompt.focus({ preventScroll: true });
    close();
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function render() {
    const caret = prompt.selectionEnd;
    const match = prompt.value
      .slice(0, caret)
      .match(/(?<!\w)@([a-z]*[ \t]*\d*)$/i);
    if (
      !match ||
      prompt.selectionStart !== caret ||
      /\w/.test(prompt.value[caret] ?? "")
    )
      return close();
    const query = (match[1] ?? "").toLowerCase().replace(/[ \t]/g, "");
    options = getImages().filter(
      (image) =>
        StudioUI.safe(image.url) &&
        image.reference_key.toLowerCase().replace(" ", "").startsWith(query),
    );
    if (!options.length) return close();
    start = caret - match[0].length;
    list.replaceChildren(
      ...options.map((image, index) => {
        const row = StudioUI.el("div", "recast-image-option");
        row.id = `recast-image-option-${index}`;
        row.setAttribute("role", "option");
        const thumbnail = StudioUI.image(image);
        thumbnail.setAttribute("aria-hidden", "true");
        row.append(
          thumbnail,
          StudioUI.el("span", "", `@${image.reference_key}`),
          StudioUI.el("span", "recast-image-option-name", image.name),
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
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight((active + step + options.length) % options.length);
      list.children[active].scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !event.shiftKey) {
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
  const configurations = new Map();
  let item,
    returnFocus,
    keepOriginalBgm,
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
      keep_original_bgm: keepOriginalBgm,
    };
  }
  async function sync(extra) {
    const value = readConfiguration();
    remember(value);
    await syncConfiguration(value, item, extra);
  }
  function remember(configuration) {
    configurations.set(item.template_id, {
      ...configuration,
      images: images.map((image) => ({ ...image })),
    });
  }
  async function callRecastTool(name, args) {
    const value = await callTool(name, args);
    if (
      name === "quote_recast_generation" &&
      value.quote_id &&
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
    remember(readConfiguration());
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
    item = selected;
    const stored = window.openai?.widgetState?.soldyRecastConfiguration;
    const previous =
      configurations.get(item.template_id) ||
      (stored?.template_id === item.template_id && stored) ||
      {};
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
    byId("source-name").textContent = item.name;
    const seconds =
      recipe.duration_seconds ||
      (item.durationMs && Math.round(item.durationMs / 1000));
    byId("source-details").textContent = seconds
      ? "Reference video · " + seconds + " s"
      : "Reference video";
    prompt.value = (previous.user_input || "").replace(
      /@material:\[(Image [1-9]\d*)\]/g,
      "@$1",
    );
    form.elements.ratio.value = values.ratio || "";
    form.elements.resolution.value = values.resolution || "";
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
        creditLabel: "estimated credits",
        quoteArgs: (configuration) => configuration,
        submit: "generate_recast_video",
        status: "get_recast_generation",
      },
    });
    controller.refresh();
    byId("draft-title").focus();
  }
  open.dispose = () => {
    controller?.dispose();
    materials.close();
    mentions.close();
    settings.close();
  };
  return open;
}
