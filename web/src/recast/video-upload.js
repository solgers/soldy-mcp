(() => {
  const input = document.getElementById("file"),
    status = document.getElementById("status");
  const pending = new Map();
  let seq = 0,
    origin,
    hostTools = false,
    canSync = false,
    canMessage = false,
    tracking,
    choseFile = false,
    closed = false;
  const notified = new Set();
  window.addEventListener("pagehide", () => {
    closed = true;
  });
  const send = (message) =>
    window.parent.postMessage(
      { jsonrpc: "2.0", ...message },
      origin && origin !== "null" ? origin : "*",
    );
  function request(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error("The client did not respond."));
      }, 120000);
      pending.set(id, { resolve, reject, timer });
      send({ id, method, params });
    });
  }
  window.addEventListener("message", (e) => {
    if (
      e.source !== parent ||
      (origin && origin !== e.origin) ||
      e.data?.jsonrpc !== "2.0"
    )
      return;
    const p = pending.get(e.data.id);
    if (!p) return;
    if (!("result" in e.data || "error" in e.data)) return;
    origin = e.origin;
    pending.delete(e.data.id);
    clearTimeout(p.timer);
    if (e.data.error) p.reject(Error(e.data.error.message));
    else p.resolve(e.data.result);
  });
  async function call(name, args) {
    const r = hostTools
      ? await request("tools/call", { name, arguments: args })
      : await window.openai.callTool(name, args);
    if (r.isError)
      throw Error(
        r.content?.find((x) => x.type === "text")?.text || "Upload failed.",
      );
    return r.structuredContent;
  }
  const bytesPerPart = 384 * 1024;
  async function encode(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192)
      text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  async function checkMetadata(file) {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        const fail = () =>
          reject(Error("Could not read the video's duration and dimensions."));
        const timer = setTimeout(fail, 5000);
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          fail();
        };
        video.src = url;
      });
      if (
        !Number.isFinite(video.duration) ||
        video.duration <= 0 ||
        video.duration > 180
      )
        throw Error("Choose a video up to 3 minutes long.");
      if (video.videoWidth * video.videoHeight < 409600)
        throw Error(
          "Choose a higher-resolution video (at least 409,600 pixels).",
        );
    } finally {
      video.onerror = null;
      video.onloadedmetadata = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  }
  function renderReference(ref) {
    document.querySelector(".picker").hidden = ref.status !== "failed";
    status.textContent =
      ref.error ||
      (ref.status === "failed"
        ? "Video import failed."
        : ref.status === "ready"
          ? "Original video ready."
          : "Original video imported. Processing…");
    status.textContent += ` Reference: ${ref.reference_id}`;
  }
  async function continueInChat(ref) {
    if (closed || notified.has(ref.reference_id)) return;
    notified.add(ref.reference_id);
    const ids = [ref.reference_id, ref.template_id].filter(
      (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id),
    );
    const text = `My Recast original is ready (${ids.join(", ")}). Continue in chat using my previous edit request and assets. Ask only for what is missing, or quote the edit for my approval. Do not open a creation card or generate yet.`;
    try {
      if (canMessage) {
        const reply = await request("ui/message", {
          role: "user",
          content: [{ type: "text", text }],
        });
        if (!reply?.isError) return;
      } else if (window.openai?.sendFollowUpMessage) {
        await window.openai.sendFollowUpMessage({ prompt: text });
        return;
      }
    } catch {
      // A lost acknowledgement may already have started a turn. Never resend.
    }
    status.textContent += " Continue in chat using this reference.";
  }
  function report(ref) {
    renderReference(ref);
    // The ready message carries the reference even if context sync is unavailable.
    if (canSync)
      void request("ui/update-model-context", {
        structuredContent: { recast_reference: ref },
      }).catch(() => {});
    if (ref.status === "ready") void continueInChat(ref);
    try {
      Promise.resolve(
        window.openai?.setWidgetState?.({ recastReference: ref }),
      ).catch(() => {});
    } catch {
      // Persistence is optional. Keep tracking the upload in this card.
    }
  }
  async function track(ref) {
    if (tracking === ref.reference_id) return;
    tracking = ref.reference_id;
    try {
      for (
        let i = 0;
        ["pending", "processing", "queued"].includes(ref.status);
        i++
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, i < 30 ? 2000 : 15000),
        );
        if (closed) return;
        ref = await call("get_recast_reference", { reference_id: tracking });
        if (closed) return;
        report(ref);
      }
    } catch {
      status.textContent = `Imported ${ref.reference_id}. Check its status in chat.`;
    } finally {
      tracking = undefined;
      input.disabled = ref.status !== "failed";
    }
  }
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    choseFile = true;
    input.disabled = true;
    let ref;
    try {
      if (
        !/\.(mp4|mov|mkv)$/i.test(file.name) ||
        file.size <= 0 ||
        file.size > 300000000
      )
        throw Error("Choose an MP4, MOV or MKV video up to 300 MB.");
      await checkMetadata(file);
      let id;
      for (let offset = 0; offset < file.size; offset += bytesPerPart) {
        status.textContent =
          "Uploading " +
          file.name +
          " · " +
          Math.floor((100 * offset) / file.size) +
          "%";
        const result = await call("upload_recast_video_part", {
          ...(id ? { upload_id: id } : {}),
          name: file.name,
          size: file.size,
          offset,
          part: await encode(file.slice(offset, offset + bytesPerPart)),
        });
        if (offset + bytesPerPart >= file.size) {
          if (!result?.reference_id)
            throw Error(
              "The import response was incomplete. Check recent references before retrying.",
            );
          ref = result;
        } else {
          if (!result?.upload_id || result.offset !== offset + bytesPerPart)
            throw Error("Upload interrupted.");
          id = result.upload_id;
        }
      }
      report(ref);
      if (["pending", "processing", "queued"].includes(ref.status))
        await track(ref);
    } catch (e) {
      status.textContent = ref
        ? `Imported ${ref.reference_id}. Check its status to continue.`
        : e.message;
    } finally {
      input.value = "";
      input.disabled = Boolean(ref) && document.querySelector(".picker").hidden;
    }
  };
  function init() {
    const saved = window.openai?.widgetState?.recastReference;
    if (saved?.reference_id) {
      renderReference(saved);
      input.disabled = saved.status !== "failed";
      if (
        (hostTools || window.openai?.callTool) &&
        ["pending", "processing", "queued"].includes(saved.status)
      )
        void track(saved);
      return;
    }
    status.textContent =
      hostTools || window.openai?.callTool
        ? ""
        : "File selection is unavailable in this client.";
    input.disabled = !(hostTools || window.openai?.callTool);
  }
  init();
  request("ui/initialize", {
    appInfo: { name: "Soldy Recast upload", version: "1.0.0" },
    protocolVersion: "2026-01-26",
    appCapabilities: {},
  })
    .then((r) => {
      hostTools = Boolean(r.hostCapabilities?.serverTools);
      canSync = Boolean(r.hostCapabilities?.updateModelContext);
      canMessage = Boolean(r.hostCapabilities?.message?.text);
      send({ method: "ui/notifications/initialized", params: {} });
      if (!choseFile) init();
    })
    .catch(() => {
      if (!window.openai?.callTool)
        status.textContent = "File selection is unavailable in this client.";
    });
})();
