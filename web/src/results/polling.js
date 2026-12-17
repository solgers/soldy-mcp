// Keep long-running jobs current with progressively fewer status reads.
// The caller stops the scheduler on completion or card teardown.
// biome-ignore lint/correctness/noUnusedVariables: shared by both result templates
function createResultPolling(read) {
  let timer;
  let started;
  let observer;
  let inView = true;
  let lastWake = -Infinity;
  function check(recover = false) {
    clearTimeout(timer);
    if (started !== undefined) read(recover);
  }
  // Scrolling a frame out of the transcript need not hide its document.
  // Catch up on return, even if the host dropped the last status response.
  function wake() {
    if (started === undefined || document.hidden || !inView) return;
    const now = Date.now();
    if (now - lastWake < 1000) return;
    lastWake = now;
    check(true);
  }
  function pageShown(event) {
    if (event.persisted) wake();
  }
  function online() {
    if (inView && !document.hidden) check();
  }
  function stop() {
    clearTimeout(timer);
    if (started === undefined) return;
    started = undefined;
    observer?.disconnect();
    observer = undefined;
    document.removeEventListener("visibilitychange", wake);
    document.removeEventListener("resume", wake);
    window.removeEventListener("pageshow", pageShown);
    window.removeEventListener("online", online);
  }
  function schedule(failures, immediate = false) {
    if (started === undefined) {
      started = Date.now();
      inView = true;
      lastWake = -Infinity;
      document.addEventListener("visibilitychange", wake);
      document.addEventListener("resume", wake);
      window.addEventListener("pageshow", pageShown);
      window.addEventListener("online", online);
      if (typeof IntersectionObserver === "function") {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const wasVisible = inView;
            inView = entry.isIntersecting;
            if (!wasVisible && inView) wake();
          }
        });
        observer.observe(document.documentElement);
      }
    }
    clearTimeout(timer);
    if (immediate) return check();
    // Keep a slow fallback if a visibility event is lost. A frozen frame
    // will run its pending timer once the browser allows it to execute.
    const elapsed = Date.now() - started;
    const normal =
      document.hidden || !inView || elapsed >= 300000
        ? 30000
        : elapsed < 60000
          ? 5000
          : 10000;
    const delay = failures > 3 ? 60000 : Math.max(normal, 2500 * 2 ** failures);
    timer = setTimeout(check, delay);
  }
  function message(failures) {
    return failures > 3
      ? "Still unable to check progress. Retrying once a minute. You can also check the task status in chat."
      : "Could not check progress. Retrying automatically…";
  }
  return { schedule, stop, message };
}
