import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const script = readFileSync(
  new URL("../web/src/recast/video-upload.js", import.meta.url),
  "utf8",
);
const ready = {
  reference_id: "rcref_test",
  status: "ready",
  template_id: "rctpl_test",
};
const queued = { reference_id: ready.reference_id, status: "pending" };

async function mount(initial, bridge, outcome = ready) {
  const status = { textContent: "" },
    file = {},
    picker = {};
  const handlers = {},
    turns = [],
    calls = [],
    polls = [];
  const state = { recastReference: initial };
  const parent = {
    postMessage({ id, method, params }) {
      if (!id) return;
      let result = {};
      if (method === "ui/initialize") {
        result = {
          hostCapabilities: {
            serverTools: {},
            updateModelContext: {},
            message:
              bridge === "legacy" || bridge === "none" ? {} : { text: {} },
          },
        };
      } else if (method === "ui/update-model-context") {
        return; // Context synchronization must not block the follow-up.
      } else if (method === "tools/call") {
        calls.push(params.name);
        result = { structuredContent: outcome };
      } else if (method === "ui/message") {
        assert.equal(params.role, "user");
        turns.push(params.content[0].text);
        result = { isError: bridge === "reject" };
      }
      queueMicrotask(() =>
        handlers.message({
          source: parent,
          origin: "https://host.example",
          data: { jsonrpc: "2.0", id, result },
        }),
      );
    },
  };
  const openai = {
    widgetState: state,
    setWidgetState(next) {
      Object.assign(state, next);
    },
  };
  if (bridge === "legacy")
    openai.sendFollowUpMessage = ({ prompt }) => turns.push(prompt);
  runInNewContext(script, {
    window: {
      parent,
      openai,
      addEventListener(name, fn) {
        handlers[name] = fn;
      },
    },
    document: {
      getElementById: (id) => (id === "file" ? file : status),
      querySelector: () => picker,
    },
    parent,
    setTimeout(fn, ms) {
      if (ms !== 120000) polls.push(fn);
    },
    clearTimeout() {},
  });
  await setImmediate();
  for (const poll of polls.splice(0)) poll();
  await setImmediate();
  return { turns, calls, state, status: status.textContent };
}

for (const bridge of ["standard", "legacy"]) {
  test(`ready import resumes chat once via the ${bridge} host bridge`, async () => {
    const { turns, calls, state } = await mount(queued, bridge);
    assert.deepEqual(calls, ["get_recast_reference"]);
    assert.equal(turns.length, 1);
    assert.match(turns[0], /rcref_test, rctpl_test/);
    const restored = await mount(state.recastReference, bridge);
    assert.deepEqual(restored.turns, []);
    assert.deepEqual(restored.calls, []);
  });
}
test("a failed import starts no turn and an unavailable or rejected chat handoff stays actionable", async () => {
  const failed = await mount(queued, "standard", {
    ...queued,
    status: "failed",
  });
  assert.deepEqual(failed.turns, []);
  for (const bridge of ["none", "reject"]) {
    const result = await mount(queued, bridge);
    assert.equal(result.turns.length, bridge === "reject" ? 1 : 0);
    assert.match(result.status, /Continue in chat/);
    assert.deepEqual(result.calls, ["get_recast_reference"]);
  }
});
