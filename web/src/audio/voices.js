(() => {
  const byId = (id) => document.getElementById(id);
  const grid = byId("voices");
  const more = byId("more");
  const feedback = byId("feedback");
  const choices = new Map();
  let results;
  let player;
  let selected;
  let sending = false;
  let disposed = false;

  function stop() {
    if (!player) return;
    const { audio, button, name } = player;
    player = undefined;
    audio.pause();
    button.classList.remove("playing");
    button.setAttribute("aria-label", `Play ${name}`);
  }

  function preview(button, name, url) {
    const same = player?.button === button;
    stop();
    if (same) return;
    const audio = new Audio();
    player = { audio, button, name };
    feedback.textContent = "";
    button.classList.add("playing");
    button.setAttribute("aria-label", `Pause ${name}`);
    audio.onended = () => {
      if (player?.audio === audio) stop();
    };
    audio.src = url;
    audio.play().catch(() => {
      if (player?.audio !== audio) return;
      stop();
      feedback.textContent = "Could not play this preview.";
    });
  }

  async function select(button, voice) {
    if (disposed || sending || selected === button) return;
    stop();
    const choice = {
      ...(results.model && { model: results.model }),
      voice_id: voice.id,
      voice_type: results.model ? "preset" : "element",
    };
    const prompt = `Continue the pending audio request with create_audio using the original text or recording and this voice.\n${JSON.stringify(choice)}`;
    sending = true;
    button.setAttribute("aria-busy", "true");
    try {
      let status = "Continuing in chat.";
      const caps = host.capabilities();
      if (caps.message?.text) {
        const result = await host.request("ui/message", {
          role: "user",
          content: [{ type: "text", text: prompt }],
        });
        if (result?.isError) throw Error("Selection declined");
      } else if (window.openai?.sendFollowUpMessage) {
        await window.openai.sendFollowUpMessage({ prompt });
      } else {
        const selection = { selected_voice: choice };
        status = "Voice selected. Continue in chat.";
        if (caps.updateModelContext) {
          const result = await host.request("ui/update-model-context", {
            structuredContent: selection,
          });
          if (result?.isError) throw Error("Selection declined");
        } else if (window.openai?.setWidgetState) {
          await window.openai.setWidgetState({
            ...window.openai.widgetState,
            ...selection,
          });
        } else {
          await navigator.clipboard.writeText(prompt);
          status = "Voice copied. Paste it into chat.";
        }
      }
      if (disposed) return;
      selected?.setAttribute("aria-pressed", "false");
      selected = button;
      selected.setAttribute("aria-pressed", "true");
      feedback.textContent = status;
    } catch {
      if (!disposed)
        feedback.textContent = `Could not confirm the selection. Voice ID: ${voice.id}`;
    } finally {
      sending = false;
      button.removeAttribute("aria-busy");
    }
  }

  function append(voice) {
    if (choices.has(voice.id)) return;
    const tile = document.createElement("div");
    tile.className = "voice";
    const url =
      results.model && URL.canParse(voice.preview_url)
        ? new URL(voice.preview_url)
        : undefined;
    if (
      url &&
      previewOrigins.includes(url.origin) &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password
    ) {
      const button = document.createElement("button");
      button.className = "preview";
      button.setAttribute("aria-label", `Play ${voice.name}`);
      button.onclick = () => preview(button, voice.name, url.href);
      tile.append(button);
    }
    const button = document.createElement("button");
    button.className = "choice";
    button.disabled = !results.model && voice.status !== "ready";
    button.setAttribute("aria-pressed", "false");
    button.title = `Continue with ${voice.name} in chat`;
    const name = document.createElement("span");
    name.textContent = voice.name;
    const detail = document.createElement("span");
    detail.className = "subtitle";
    const label =
      voice.gender || voice.status || voice.languages?.join(", ") || "";
    detail.textContent = label.charAt(0).toUpperCase() + label.slice(1);
    button.append(name, detail);
    button.onclick = () => select(button, voice);
    tile.append(button);
    grid.append(tile);
    choices.set(voice.id, button);
  }

  function render(data) {
    if (disposed || results) return;
    if (!Array.isArray(data?.voices) && !data?.voice)
      return failure("Voices unavailable.");
    addPage(data);
  }
  function addPage(data) {
    results = data;
    for (const voice of data.voices ?? [data.voice]) append(voice);
    const total = choices.size;
    byId("count").textContent = String(total) + (data.has_more ? "+" : "");
    byId("shown").textContent = total
      ? `${total} ${total === 1 ? "voice" : "voices"} shown`
      : "No voices found";
    more.hidden = !data.has_more;
  }
  more.onclick = async () => {
    if (disposed || !results?.has_more || more.disabled) return;
    if (!host.canCall()) return failure("Ask for the next page in chat.");
    more.disabled = true;
    more.textContent = "Loading…";
    feedback.textContent = "";
    const { model, query, page, page_size } = results;
    try {
      const next = await host.call("get_audio_voices", {
        source: "presets",
        model,
        query,
        page_size,
        page: page + 1,
      });
      if (disposed) return;
      if (
        next.model !== model ||
        next.page !== page + 1 ||
        !Array.isArray(next.voices)
      )
        throw Error("Invalid page");
      const start = grid.childElementCount;
      addPage(next);
      const first = grid.children[start];
      first?.querySelector(".choice").focus({ preventScroll: true });
      if (first)
        grid.scrollTop +=
          first.getBoundingClientRect().top - grid.getBoundingClientRect().top;
    } catch {
      if (!disposed) failure("Could not load more voices. Try again.");
    } finally {
      more.disabled = false;
      more.textContent = "Load more";
    }
  };

  function failure(message) {
    if (!results) byId("shown").textContent = "";
    feedback.textContent = message;
  }
  function dispose() {
    disposed = true;
    stop();
  }
  const host = connectSoldyCard({
    name: "Soldy voices",
    render,
    failure,
    dispose,
  });
  window.addEventListener("pagehide", (event) =>
    event.persisted ? stop() : dispose(),
  );
})();
