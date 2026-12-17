// Embedded MCP Apps host with a native ChatGPT fallback. Only accept messages
// from this card's parent, and pin its origin before sending any selection.
globalThis.connectSoldyCard = ({
  name,
  render,
  mapResult = (value) => value,
  failure,
  ready,
  dispose,
  input,
}) => {
  const pending = new Map();
  let next = 1;
  let origin;
  let capabilities = {};
  let observer;
  let closed = false;
  let received = false;
  function post(payload) {
    window.parent.postMessage(
      { jsonrpc: "2.0", ...payload },
      origin && origin !== "null" ? origin : "*",
    );
  }
  function request(method, params, signal) {
    if (closed) return Promise.reject(Error("Card closed"));
    const id = next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error("Host did not respond"));
      }, 30000);
      pending.set(id, { resolve, reject, timer });
      signal?.addEventListener(
        "abort",
        () => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          reject(Error("Request superseded"));
        },
        { once: true },
      );
      post({ id, method, params });
    });
  }
  function deliver(value, meta) {
    if (closed || !value) return;
    received = true;
    render(mapResult(value, meta));
  }
  function globals(event) {
    const data = event.detail?.globals;
    if (data?.toolInput) input?.(data.toolInput);
    deliver(
      data?.toolOutput,
      data?.toolResponseMetadata ?? window.openai?.toolResponseMetadata,
    );
  }
  function receive(event) {
    const m = event.data;
    if (
      closed ||
      event.source !== window.parent ||
      (origin && event.origin !== origin) ||
      m?.jsonrpc !== "2.0"
    )
      return;
    if (m.method === "ui/resource-teardown") {
      closed = true;
      observer?.disconnect();
      window.removeEventListener("message", receive);
      window.removeEventListener("openai:set_globals", globals);
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(Error("Card closed"));
      }
      pending.clear();
      dispose?.();
      if (m.id !== undefined) post({ id: m.id, result: {} });
    } else if (m.method === "ui/notifications/tool-input") {
      input?.(m.params?.arguments);
    } else if (m.method === "ui/notifications/tool-result") {
      if (m.params?.isError) failure("Could not load this card.");
      else deliver(m.params?.structuredContent, m.params?._meta);
    } else if (m.method === "ui/notifications/host-context-changed") {
      if (m.params?.theme)
        document.documentElement.style.colorScheme = m.params.theme;
    } else if (!m.method && pending.has(m.id)) {
      const entry = pending.get(m.id);
      pending.delete(m.id);
      clearTimeout(entry.timer);
      if (m.error) entry.reject(Error("Host declined the request"));
      else {
        origin = event.origin;
        entry.resolve(m.result);
      }
    }
  }
  window.addEventListener("message", receive);
  window.addEventListener("openai:set_globals", globals);
  queueMicrotask(() =>
    deliver(window.openai?.toolOutput, window.openai?.toolResponseMetadata),
  );
  request("ui/initialize", {
    appInfo: { name, version: "0.1.0" },
    appCapabilities: {},
    protocolVersion: "2026-01-26",
  })
    .then((result) => {
      if (closed) return;
      capabilities = result?.hostCapabilities ?? {};
      const theme = result?.hostContext?.theme;
      if (theme) document.documentElement.style.colorScheme = theme;
      post({ method: "ui/notifications/initialized", params: {} });
      observer = new ResizeObserver(() =>
        post({
          method: "ui/notifications/size-changed",
          params: {
            height: Math.ceil(document.body.getBoundingClientRect().height),
          },
        }),
      );
      observer.observe(document.body);
      ready?.();
    })
    .catch(() => {
      if (!received && !closed) failure("Could not connect to the client.");
    });
  return {
    capabilities: () => capabilities,
    request,
    canCall: () => Boolean(capabilities.serverTools || window.openai?.callTool),
    async call(tool, args, signal) {
      const result = capabilities.serverTools
        ? await request("tools/call", { name: tool, arguments: args }, signal)
        : await window.openai.callTool(tool, args);
      if (result?.isError) throw Error("Could not load data");
      return mapResult(
        result.structuredContent ??
          JSON.parse(result.content.find((x) => x.type === "text").text),
        result._meta,
      );
    },
  };
};
