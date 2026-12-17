import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

const script = ["shared/reference", "materials/gallery"]
  .map((path) =>
    readFileSync(new URL(`../web/src/${path}.js`, import.meta.url), "utf8"),
  )
  .join("\n");

function mount(caps = {}, options = {}) {
  function node() {
    return {
      children: [],
      append(...children) {
        this.children.push(...children);
      },
      replaceChildren(...children) {
        this.children = children;
      },
      querySelector() {
        return {};
      },
      select() {},
      setAttribute(key, value) {
        this[key] = value;
      },
      getAttribute(key) {
        return this[key];
      },
    };
  }
  const elements = new Map();
  function element(id) {
    if (!elements.has(id))
      elements.set(id, { ...node(), dataset: { source: id } });
    return elements.get(id);
  }
  const requests = [];
  const copies = [];
  const tabs = ["uploads", "elements", "generations"].map(element);
  const calls = [];
  let card;
  runInNewContext(script, {
    window: {
      openai: {
        sendFollowUpMessage: () => requests.push("unexpected send"),
        ...options.openai,
      },
    },
    navigator: { clipboard: { writeText: (text) => copies.push(text) } },
    Image: class {},
    clearTimeout,
    document: {
      getElementById: element,
      createElement: node,
      querySelectorAll: () => tabs,
    },
    connectSoldyCard(callbacks) {
      card = callbacks;
      return {
        capabilities: () => caps,
        request: (method, params) => {
          requests.push([method, structuredClone(params)]);
          return options.reply;
        },
        canCall: () => true,
        call: (name, args) =>
          new Promise((resolve, reject) => {
            calls.push({ name, args, resolve, reject });
          }),
      };
    },
  });
  const page = {
    mode: "materials",
    workspace_id: "a",
    items: [],
    page: 1,
    source: "uploads",
    has_more: true,
  };
  return { card, page, tabs, element, calls, requests, copies };
}

test("material tabs reuse the opening page and pending reads, but not failures or another workspace", async () => {
  const { card, page, tabs, element, calls } = mount();
  card.render(page);
  element("more").onclick();
  calls[0].resolve({ ...page, page: 2, has_more: false });
  await setImmediate();
  element("elements").onclick();
  element("uploads").onclick();
  assert.equal(element("more").hidden, true);
  element("elements").onclick();
  assert.deepEqual(
    calls.map(({ args }) => [args.source, args.page]),
    [
      ["uploads", 2],
      ["products", 1],
    ],
  );
  calls[1].resolve({ ...page, source: "products" });
  await setImmediate();
  element("generations").onclick();
  calls[2].reject(Error("offline"));
  await setImmediate();
  assert.equal(element("retry").hidden, false);
  element("retry").onclick();
  calls[3].resolve({ ...page, source: "generations", workspace_id: "b" });
  await setImmediate();
  assert.ok(tabs.every((tab) => tab.disabled));
  assert.match(element("notice").textContent, /Workspace changed/);
  assert.ok(calls.every(({ name }) => name === "get_studio_materials"));
});

const draftHost = {
  message: { text: {} },
  experimental: { "openai/message": {} },
  updateModelContext: {},
};
const upload = {
  name: "First",
  token: "@material:[first]",
  reference: { reference_key: "first", url: "https://media.test/first.jpg" },
};

test("Use in chat queues one unsent draft in selection order across tabs", async () => {
  const { card, page, element, calls, requests } = mount(draftHost);
  const generated = {
    name: "Second",
    token: "@generation:[task:2]",
    reference: { reference_key: "task:2", output_index: 2 },
  };
  card.render({ ...page, items: [upload] });
  const button = element("confirm");
  assert.equal(button.disabled, true);
  element("grid").children[0].onclick();
  element("generations").onclick();
  calls[0].resolve({ ...page, source: "generations", items: [generated] });
  await setImmediate();
  element("grid").children[0].onclick();
  element("uploads").onclick();
  assert.equal(button.textContent, "Use in chat");
  assert.deepEqual(requests, []);
  await Promise.all([button.onclick(), button.onclick()]);
  assert.deepEqual(requests, [
    [
      "ui/message",
      {
        role: "user",
        content: [
          {
            type: "text",
            text: JSON.stringify({
              workspace_id: "a",
              selected_materials: [upload, generated],
            }),
            _meta: { "openai/title": "Context" },
          },
          {
            type: "text",
            text: "Use the attached images as references\n\nPrompt: ",
          },
        ],
        _meta: { "openai/message": { target: "active", send: false } },
      },
    ],
  ]);
  assert.equal(element("feedback").textContent, "Added to draft");
  element("selection").children[1].onclick();
  await button.onclick();
  assert.equal(
    requests[1][1].content[1].text,
    "Use the attached image as a reference\n\nPrompt: ",
  );
  assert.deepEqual(
    JSON.parse(requests[1][1].content[0].text).selected_materials,
    [upload],
  );
});

test("standard hosts get next-turn context or a copy, never a chat send", async () => {
  for (const context of [true, false]) {
    const { card, page, element, requests, copies } = mount({
      message: { text: {} },
      ...(context
        ? { updateModelContext: {} }
        : { experimental: { "openai/message": [] } }),
    });
    card.render({ ...page, items: [upload] });
    element("grid").children[0].onclick();
    await element("confirm").onclick();
    const selection = { workspace_id: "a", selected_materials: [upload] };
    assert.deepEqual(
      requests,
      context
        ? [["ui/update-model-context", { structuredContent: selection }]]
        : [],
    );
    assert.deepEqual(
      copies,
      context
        ? []
        : [
            `${JSON.stringify(selection)}\n\nUse the attached image as a reference\n\nPrompt: `,
          ],
    );
  }
});

test("a rejected draft offers manual copy without retrying via another bridge", async () => {
  const { card, page, element, requests, copies } = mount(draftHost, {
    reply: { isError: true },
  });
  card.render({ ...page, items: [upload] });
  element("grid").children[0].onclick();
  await element("confirm").onclick();
  assert.equal(requests.length, 1);
  assert.equal(requests[0][1]._meta["openai/message"].send, false);
  assert.deepEqual(copies, []);
  assert.equal(element("copy").hidden, false);
  assert.match(element("copy").value, /First/);
  card.render({ ...page, workspace_id: "b" });
  assert.equal(element("copy").value, "");
});

test("reopening a material card preserves widget drafts and never resubmits", async () => {
  const saved = [];
  const { card, page, element, requests } = mount(
    {},
    {
      openai: {
        widgetState: { draft: "unfinished" },
        setWidgetState: (value) => saved.push(structuredClone(value)),
      },
    },
  );
  const value = { ...page, items: [upload] };
  card.render(value);
  element("grid").children[0].onclick();
  await element("confirm").onclick();
  card.render(value);
  assert.deepEqual(saved, [
    { draft: "unfinished", workspace_id: "a", selected_materials: [upload] },
  ]);
  assert.deepEqual(requests, []);
});
