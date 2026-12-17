// biome-ignore lint/correctness/noUnusedVariables: used by the single and batch result templates
function resultView(webOrigin, safe, host) {
  const video =
    "M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm12 5 6-3v10l-6-3";
  const icons = {
    video,
    image:
      "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 14 5-5 5 5 4-4 4 4M15 8h.1",
    audio: "M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
    music: "M8 4l13-3v15a3.5 3.5 0 1 1-2-3.2V5L10 7v12a3.5 3.5 0 1 1-2-3.2Z",
    photo:
      "M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 2v10l4-4 6 6 3-3 3 3V4Zm12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    chevron: "m5 9 7 7 7-7",
    resolution: "M2 9l5-6h10l5 6-10 12L2 9Zm0 0h20M12 3L8 9l4 12 4-12-4-6",
    ratio:
      "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
    time: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
    chat: "M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4Z",
    download: "M12 3v12m-5-5 5 5 5-5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5",
    reference:
      "M18 10V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h5M3 15l5-5 4 4 3-3M14 18h8m-4-4v8M13 7h.1",
    play: "M6 4v16l13-8L6 4Z",
    pause: "M8 5v14M16 5v14",
    volume: "M3 10h4l5-5v14l-5-5H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14",
    muted: "M3 10h4l5-5v14l-5-5H3ZM16 10l5 5m-5 0 5-5",
    full: "M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4",
  };
  function el(tag, cls, value) {
    const node = document.createElement(tag);
    node.className = cls;
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", icons[name]);
    svg.append(path);
    return svg;
  }
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const label = (value) =>
    text(value)
      .replaceAll("_", " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/\bUgc\b/g, "UGC");
  const resolution = (data) =>
    text(data.resolution) ||
    (Number.isFinite(data.resolution) && `${data.resolution}p`);
  const duration = (data) =>
    Number.isFinite(data.duration) && data.duration > 0
      ? `${+data.duration.toFixed(2)}s`
      : "";
  function metadata(data) {
    const studio =
      data.status_tool === "open_marketing_result"
        ? "Marketing Studio"
        : data.status_tool === "show_recast_result"
          ? "Recast Studio"
          : data.kind === "audio"
            ? "Audio Studio"
            : "Quick Generator";
    const info = el("div", "result-info");
    const line = el("div", "result-line");
    function fact(value, symbol) {
      if (!value) return;
      const item = el("span", "result-fact");
      if (symbol) item.append(icon(symbol));
      item.append(value);
      line.append(item);
    }
    fact(studio, data.kind);
    const title =
      text(data.template_name) ||
      label(data.module) ||
      text(data.model) ||
      label(data.mode);
    fact(title);
    fact(resolution(data), "resolution");
    fact(text(data.ratio), "ratio");
    fact(duration(data), "time");
    if (data.kind === "audio") {
      const voice = text(data.voice_name) || label(data.mode);
      if (voice !== title) fact(voice);
    }
    appendReferences(line, data);
    info.append(line);
    if (text(data.prompt))
      info.append(el("p", "result-prompt", text(data.prompt)));
    return info;
  }
  function appendReferences(parent, data) {
    const refs = el("span", "result-refs");
    for (const src of Array.isArray(data.references) ? data.references : []) {
      if (!safe(src)) continue;
      const img = el("img", "result-ref");
      img.alt = "Reference image";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => img.remove();
      img.src = src;
      refs.append(img);
      if (data.grouped && refs.childElementCount === 5) break;
    }
    if (refs.childElementCount) parent.append(refs);
  }
  function record(data) {
    const more = el("details", "result-record");
    more.append(el("summary", "", "Details"));
    const list = el("dl", "result-fields");
    const row = (key, value) => {
      if (!value) return;
      list.append(el("dt", "", key), el("dd", "", value));
    };
    row("Prompt", text(data.prompt));
    row("Template", text(data.template_name) || label(data.module));
    row("Model", text(data.model));
    row("Mode", label(data.mode));
    row("Resolution", resolution(data));
    row("Aspect ratio", text(data.ratio));
    row("Duration", duration(data));
    row("Voice", text(data.voice_name));
    row("Hook", text(data.hook_name) || text(data.hook_id));
    row("Quality", text(data.quality));
    row("Format", text(data.format).toUpperCase());
    row(
      "Music",
      typeof data.keep_original_bgm === "boolean"
        ? data.keep_original_bgm
          ? "Keep original"
          : "Original off"
        : "",
    );
    row("Version", label(data.media_variant));
    if (data.created_at && Number.isFinite(Date.parse(data.created_at)))
      row("Created", new Date(data.created_at).toLocaleString());
    row("Task ID", text(data.task_id));
    row("Template ID", text(data.marketing_template_id));
    more.append(list);
    return more;
  }
  function credits(data, compact = false) {
    if (data.credit_refunded === true) return "Refunded";
    const final = data.status === "succeeded";
    if (
      !final &&
      ["failed", "cancelled", "canceled", "unavailable"].includes(data.status)
    )
      return "";
    const amount = final
      ? data.charged_cost
      : (data.reserved_credit_cost ??
        (data.status_tool === "open_marketing_result"
          ? data.charged_cost
          : undefined));
    if (!Number.isFinite(amount) || amount < 0 || (!final && !amount))
      return "";
    const count = `${amount} credit${amount === 1 ? "" : "s"}`;
    return final && compact
      ? count
      : `${count} ${final ? "charged" : "reserved"}`;
  }
  function reference(data, previewIndex, title = "Reference") {
    const button = el("button", "result-reference");
    button.type = "button";
    if (data.grouped) {
      button.setAttribute("aria-label", "Use in chat");
      button.append(icon("chat"), "Use in chat");
    } else {
      button.setAttribute("aria-label", title);
      button.append(icon("reference"), title);
    }
    const selection = {
      selected_result: {
        task_id: data.task_id,
        status_tool: data.status_tool || "show_quick_result",
        media_type: data.kind,
        preview_index: previewIndex,
      },
    };
    const note = el("span", "reference-note");
    note.setAttribute("role", "status");
    button.onclick = async () => {
      const prompt = `Use the attached ${data.kind} as a reference\n\nPrompt: `;
      const context = JSON.stringify(selection);
      button.disabled = true;
      try {
        const caps = host.capabilities();
        const drafts = caps.experimental?.["openai/message"];
        // Standard ui/message sends immediately. Only a host advertising the
        // draft extension can append both a removable context and editable text.
        if (
          caps.message?.text &&
          drafts &&
          typeof drafts === "object" &&
          !Array.isArray(drafts)
        ) {
          const r = await host.call("ui/message", {
            role: "user",
            content: [
              {
                type: "text",
                text: context,
                _meta: { "openai/title": "Context" },
              },
              { type: "text", text: prompt },
            ],
            _meta: { "openai/message": { target: "active", send: false } },
          });
          if (r?.isError) throw Error("Draft declined");
          note.textContent = "Added to draft";
          return;
        }
        if (caps.updateModelContext) {
          const r = await host.call("ui/update-model-context", {
            structuredContent: selection,
          });
          if (r?.isError) throw Error("Selection declined");
        } else if (window.openai?.setWidgetState) {
          await window.openai.setWidgetState({
            ...window.openai.widgetState,
            ...selection,
          });
        } else {
          await navigator.clipboard.writeText(`${context}\n\n${prompt}`);
          note.textContent = "Reference copied. Paste it into chat.";
          return;
        }
        note.textContent = "Reference selected";
      } catch {
        note.textContent = `Use task ${data.task_id}, preview ${previewIndex + 1} in chat.`;
      } finally {
        button.disabled = false;
      }
    };
    return [button, note];
  }
  function actions(data, download, index) {
    if (data.grouped) {
      const bar = el("div", "batch-actions");
      bar.addEventListener(
        "click",
        () => {
          for (const status of bar.querySelectorAll('[role="status"]'))
            status.textContent = "";
        },
        true,
      );
      if (data.task_id) bar.append(...reference(data, index));
      if (download) {
        download.title = `Download ${data.kind}`;
        download.append(icon("download"));
        bar.append(download);
      }
      return bar;
    }
    const bar = el("div", "result-actions");
    if (download) bar.append(download);
    if (data.task_id) bar.append(...reference(data, index));
    const cost = credits(data);
    if (cost) bar.append(el("span", "result-cost", cost));
    const link = data.share_url || data.project_url;
    if (typeof link === "string" && URL.canParse(link)) {
      const url = new URL(link);
      if (
        url.origin === webOrigin &&
        !url.username &&
        !url.password &&
        url.pathname.startsWith("/app/")
      ) {
        const a = el(
          "a",
          "result-link",
          data.project_url ? "Project ↗" : "Share page ↗",
        );
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        bar.append(a);
      }
    }
    return bar;
  }
  function modelName(data) {
    return label(text(data.model).replaceAll("-", " ")).replace(
      /\b(?:Gpt|Tts)\b/g,
      (word) => word.toUpperCase(),
    );
  }
  function clock(seconds, compact = false) {
    if (!Number.isFinite(seconds)) return "--:--";
    const minutes = Math.floor(seconds / 60).toString();
    const rest = Math.floor(seconds % 60)
      .toString()
      .padStart(2, "0");
    return `${compact ? minutes : minutes.padStart(2, "0")}:${rest}`;
  }
  function summary(data, media, download, index) {
    const row = el("figcaption", "result-summary");
    const copy = el("div", "summary-copy");
    const audio = data.kind === "audio";
    const prompt = text(data.prompt);
    const title = prompt || text(data.voice_name) || label(data.kind);
    const symbol = el("span", "summary-icon");
    symbol.append(
      icon(audio ? "music" : data.kind === "video" ? "video" : "photo"),
    );
    const meta = el("span", "summary-meta");
    const model = modelName(data);
    if (audio) {
      const update = () => {
        const total = Number.isFinite(media.duration)
          ? media.duration
          : data.duration;
        meta.textContent = [model, total > 0 && clock(total, true)]
          .filter(Boolean)
          .join(", ");
      };
      update();
      media.addEventListener("durationchange", update);
    } else {
      const ratio =
        data.ratio === "square" || data.resolution === "square"
          ? "1:1"
          : text(data.ratio);
      meta.textContent = [
        model,
        ratio,
        data.resolution !== "square" && resolution(data),
        data.kind === "video" && duration(data),
        credits(data, true),
      ]
        .filter(Boolean)
        .join(", ");
    }
    copy.append(symbol, el("strong", "summary-title", title), meta);
    row.append(copy);
    if (prompt) {
      const toggle = el("button", "prompt-toggle", "Prompt");
      const full = el("p", "summary-prompt", prompt);
      full.id = "generation-prompt";
      full.hidden = true;
      toggle.type = "button";
      toggle.append(icon("chevron"));
      toggle.setAttribute("aria-label", "Prompt");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", full.id);
      toggle.onclick = () => {
        full.hidden = !full.hidden;
        toggle.setAttribute("aria-expanded", String(!full.hidden));
      };
      row.append(toggle, full);
    }
    if (!audio && data.task_id)
      row.append(...reference(data, index, "Use as reference"));
    if (download) row.append(download);
    return row;
  }
  // The waveform doubles as a seek track. It stays usable when a media host
  // permits playback but cannot provide samples for waveform decoding.
  function waveform(media, grouped) {
    const wave = el("div", "audio-wave");
    const bars = grouped ? 36 : 80;
    const tracks = Array.from({ length: 2 }, () => {
      const track = icon("audio");
      track.setAttribute("viewBox", `0 0 ${bars * 6} 150`);
      track.setAttribute("preserveAspectRatio", "none");
      wave.append(track);
      return track.querySelector("path");
    });
    function draw(heights) {
      const lines = heights
        .map((v, i) => `M${i * 6 + 3} ${75 - v}v${v * 2 || 0.1}`)
        .join("");
      for (const track of tracks) track.setAttribute("d", lines);
    }
    // A regular meter marks the timeline until real samples are available.
    const meter = grouped ? [14, 40, 64, 40] : [5, 14, 23, 14];
    draw(Array.from({ length: bars }, (_, i) => meter[i % meter.length]));
    media.addEventListener(
      "loadedmetadata",
      async () => {
        const url = media.currentSrc;
        if (
          !wave.isConnected ||
          !window.OfflineAudioContext ||
          !safe(url) ||
          !(media.duration > 0 && media.duration <= 60)
        )
          return;
        try {
          const response = await fetch(url, {
            credentials: "omit",
            redirect: "error",
            cache: "force-cache",
            signal: AbortSignal.timeout(8000),
            referrerPolicy: "no-referrer",
          });
          const size = Number(response.headers.get("content-length"));
          if (
            !response.ok ||
            !response.headers.get("content-type")?.startsWith("audio/") ||
            !(size > 0 && size <= 2 * 1024 * 1024) ||
            !wave.isConnected
          ) {
            await response.body?.cancel();
            return;
          }
          const bytes = await response.arrayBuffer();
          if (
            !wave.isConnected ||
            media.currentSrc !== url ||
            bytes.byteLength > size
          )
            return;
          const context = new OfflineAudioContext(1, 1, 8000);
          const buffer = await context.decodeAudioData(bytes);
          const samples = buffer.getChannelData(0);
          const peaks = Array.from({ length: bars }, (_, i) => {
            const end = Math.floor(((i + 1) * samples.length) / bars);
            let peak = 0;
            for (let j = Math.floor((i * samples.length) / bars); j < end; j++)
              peak = Math.max(peak, Math.abs(samples[j]));
            return peak;
          });
          const max = Math.max(...peaks, 0.001);
          draw(peaks.map((p) => Math.round((72 * p) / max)));
        } catch {
          // CORS, CSP and codec support may differ from the media element.
        }
      },
      { once: true },
    );
    return wave;
  }
  function player(media, stage, data) {
    const audio = data?.kind === "audio";
    const compact = audio && !data.grouped;
    const wave = audio ? waveform(media, data.grouped) : undefined;
    const controls = wave && !compact ? wave : el("div", "player-bar");
    const button = (name, key, run) => {
      const b = el("button", "player-button");
      b.type = "button";
      b.setAttribute("aria-label", name);
      b.append(icon(key));
      b.onclick = run;
      return b;
    };
    function nativeControls() {
      // Keep the tile actions reachable when the focused player disappears.
      if (stage.contains(document.activeElement))
        stage.closest(".batch-tile")?.focus({ preventScroll: true });
      media.onclick = null;
      media.controls = true;
      controls.hidden = true;
      stage.classList.add("native-controls");
    }
    const play = button("Play", "play", async () => {
      if (!media.paused) return media.pause();
      try {
        await media.play();
      } catch {
        nativeControls();
      }
    });
    const counter = el("span", "player-time");
    const seek = el("input", "player-seek");
    seek.type = "range";
    seek.step = "0.1";
    seek.min = "0";
    seek.setAttribute("aria-label", "Playback position");
    seek.oninput = () => {
      media.currentTime = Number(seek.value);
      updateTime();
    };
    const sound = button("Mute", "volume", () => {
      media.muted = !media.muted;
    });
    const full = button("Full screen", "full", async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (document.fullscreenEnabled && stage.requestFullscreen)
          await stage.requestFullscreen();
        else media.webkitEnterFullscreen?.();
      } catch {
        nativeControls();
      }
    });
    if (
      !(document.fullscreenEnabled && stage.requestFullscreen) &&
      !media.webkitEnterFullscreen
    )
      full.hidden = true;
    function updateTime() {
      const total = media.duration;
      seek.disabled = !(Number.isFinite(total) && total > 0);
      seek.max = seek.disabled ? "1" : String(total);
      seek.value = String(media.currentTime || 0);
      const played = seek.disabled ? 0 : (100 * media.currentTime) / total;
      (wave || seek).style.setProperty("--played", `${played}%`);
      const end = compact && !Number.isFinite(total) ? data.duration : total;
      counter.textContent = `${clock(media.currentTime || 0, compact)} / ${clock(end, compact)}`;
      seek.setAttribute("aria-valuetext", counter.textContent);
    }
    function playback() {
      play.setAttribute("aria-label", media.paused ? "Play" : "Pause");
      play.replaceChildren(icon(media.paused ? "play" : "pause"));
      stage.classList.toggle("is-playing", !media.paused);
    }
    media.onplay = media.onpause = media.onended = playback;
    media.onclick = () => play.click();
    media.ontimeupdate =
      media.ondurationchange =
      media.onloadedmetadata =
        updateTime;
    media.onvolumechange = () => {
      sound.setAttribute("aria-label", media.muted ? "Unmute" : "Mute");
      sound.replaceChildren(icon(media.muted ? "muted" : "volume"));
    };
    updateTime();
    media.controls = false;
    if (compact) {
      wave.append(seek);
      controls.append(play, wave, counter);
    } else if (wave) {
      wave.append(play, seek);
    } else controls.append(play, seek, counter, sound, full);
    return controls;
  }
  function present(parent, data, media, download, index = 0) {
    const quick = data.status_tool === "show_quick_result";
    const box = el("div", quick ? "result-panel is-quick" : "result-panel");
    const stage = el("div", "result-stage");
    if (quick) {
      if (data.kind === "audio") {
        box.classList.add("is-audio");
        if (data.grouped) {
          const caption = el("div", "audio-caption");
          caption.append(
            el(
              "strong",
              "",
              text(data.voice_name) || label(data.mode) || "Audio",
            ),
          );
          if (["male", "female"].includes(data.voice_gender))
            caption.append(el("span", "", label(data.voice_gender)));
          stage.append(caption);
        }
      }
      stage.append(media);
      appendReferences(stage, data);
      box.append(stage);
      if (data.kind !== "image") box.append(player(media, box, data));
      parent.append(
        box,
        data.grouped
          ? actions(data, download, index)
          : summary(data, media, download, index),
      );
      return box;
    }
    const info = metadata(data);
    if (data.kind === "audio") {
      box.classList.add("is-audio");
      box.append(info, media);
    } else {
      stage.append(media, info);
      box.append(stage);
      if (data.kind === "video") box.append(player(media, box));
      if (data.kind === "image") {
        const toggle = el("button", "result-toggle", "Hide info");
        toggle.type = "button";
        toggle.onclick = () => {
          info.hidden = !info.hidden;
          toggle.textContent = info.hidden ? "Show info" : "Hide info";
        };
        stage.append(toggle);
      }
    }
    parent.append(box, actions(data, download, index));
    if (!data.grouped) parent.append(record(data));
    return box;
  }
  return { metadata, record, credits, present, icon, el, modelName };
}
