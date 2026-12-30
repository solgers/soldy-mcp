const failure = (text) => ({
  isError: true,
  content: [{ type: "text", text }],
});
function pending(state) {
  const payload = {
    ok: true,
    result: {
      ...state,
      rendering: true,
      status: "pending",
      message: "Poll render.status. Do not submit the queue again.",
    },
  };
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

// One AE queue per connection. The native render call occupies the editor,
// so polling while it runs must never send another request to the editor.
export function renderQueue(ae) {
  let job;
  const available =
    ae.operations.has("render.start") && ae.operations.has("render.status");
  async function dispatch(name, params, run) {
    if (!available || name === "ae_catalog") return run();
    const operation =
      name === "ae_do" && params.contract === ae.status.contract
        ? params.operation
        : null;
    const status = operation === "render.status";
    if (job) {
      if (!status)
        return failure(
          "Check render.status before issuing another AE command.",
        );
      if (!job.settled) return pending(job.snapshot);
      const live = await run();
      const current = live.structuredContent?.result;
      if (live.isError || !current || current.rendering) return live;
      const previous = job;
      job = undefined;
      const matched = previous.queued.map((q) =>
        current.items?.find(
          (item) =>
            item.index === q.index &&
            item.comp === q.comp &&
            JSON.stringify(item.outputs) === JSON.stringify(q.outputs),
        ),
      );
      if (
        previous.project !== live.structuredContent.context?.project?.file ||
        !matched.every((item) => item?.status === "DONE")
      ) {
        const summary = matched.map((x) => x?.status ?? "missing").join(", ");
        return failure(
          "Could not verify render completion (" +
            summary +
            "). Inspect render.status before any retry. " +
            (previous.error ?? ""),
        );
      }
      return live;
    }
    if (operation !== "render.start") return run();
    if (
      params.args !== undefined &&
      (!params.args ||
        typeof params.args !== "object" ||
        Array.isArray(params.args) ||
        Object.keys(params.args).length)
    )
      return failure("render.start takes no arguments.");
    const pre = await ae.call(name, {
      contract: ae.status.contract,
      operation: "render.status",
    });
    if (pre.isError) return pre;
    const snapshot = pre.structuredContent?.result;
    const queued = snapshot?.items?.filter((i) => i.status === "QUEUED");
    if (!queued?.length || snapshot.rendering)
      return failure("No idle queued items. Inspect render.status.");
    const active = {
      snapshot,
      queued,
      project: pre.structuredContent.context?.project?.file,
      settled: false,
    };
    job = active;
    void ae
      .call(name, {
        contract: ae.status.contract,
        operation,
        timeoutMs: 30 * 60_000,
      })
      .then((res) => {
        if (res.isError)
          active.error = "The native render call reported an error.";
      })
      .catch(() => {
        active.error = "The native render connection was interrupted.";
      })
      .finally(() => {
        active.settled = true;
      });
    return pending(snapshot);
  }
  return { available, dispatch };
}
