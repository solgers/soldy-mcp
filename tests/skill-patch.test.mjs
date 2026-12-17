import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applySkill,
  previewSkill,
  verifySkill,
} from "../skills/soldy/scripts/patch-skill.mjs";

const file = "SKILL.md";
const files = Object.freeze({
  [file]:
    "\uFEFFTitle  \r\nvendor.render(model_id)\r\nvendor.render(prompt)\r\n",
  "notes.md": "Call vendor.lookup.",
});
const edits = [
  { file, line: 2, before: "vendor.render", after: "create_video" },
  { file, line: 3, before: "vendor.render", after: "create_video" },
  { file: "notes.md", line: 1, before: "vendor.lookup", after: "get_models" },
];
const review = previewSkill(files, edits);

test("preview and apply only selected tool names, preserving every other byte", () => {
  assert.equal(
    review.text,
    [
      '#1 "SKILL.md" L2\n- "vendor.render"\n+ "create_video"',
      '#2 "SKILL.md" L3\n- "vendor.render"\n+ "create_video"',
      '#3 "notes.md" L1\n- "vendor.lookup"\n+ "get_models"',
    ].join("\n\n"),
  );
  assert.deepEqual(applySkill(files, edits, review.id, [3, 1]), {
    [file]:
      "\uFEFFTitle  \r\ncreate_video(model_id)\r\nvendor.render(prompt)\r\n",
    "notes.md": "Call get_models.",
  });
});

test("prose stays untouched and free-form edits cannot be smuggled into a review", () => {
  const source = { [file]: "Connect Vendor. Film @Product with Happy Wan." };
  assert.equal(previewSkill(source, []).text, "");
  for (const [before, after] of [
    ["", "create_video"],
    ["Vendor", ""],
    ["Connect Vendor", "Connect Soldy"],
    ["@Product", "create_image"],
    ["Product", "create_image"],
    ["Vendor", "Use create_video"],
    ["Vendor", "create_video()"],
    ["Vendor", "create\u202e_video"],
  ]) {
    assert.throws(
      () => previewSkill(source, [{ line: 1, before, after }]),
      /Invalid|Partial/,
    );
  }
});

test("no implicit approval or re-use after a change to the source, order or proposal", () => {
  for (const invalid of [undefined, true, [], [0], [1, 5], ["1"]]) {
    assert.throws(
      () => applySkill(files, edits, review.id, invalid),
      /approved/,
    );
  }
  assert.throws(() => applySkill(files, edits, undefined, [1]), /Stale/);
  assert.throws(
    () => applySkill({ ...files, other: "" }, edits, review.id, [1]),
    /Stale/,
  );
  assert.throws(
    () => applySkill(files, [...edits].reverse(), review.id, [1]),
    /Stale/,
  );
  assert.throws(
    () =>
      applySkill(
        files,
        [{ ...edits[0], after: "other" }, ...edits.slice(1)],
        review.id,
        [1],
      ),
    /Stale/,
  );
});

test("missing, ambiguous and overlapping anchors fail closed", () => {
  const first = edits[0];
  assert.throws(
    () => previewSkill(files, [first, { ...first, file: [file] }]),
    /Invalid/,
  );
  assert.throws(() => previewSkill(files, [{ ...first, line: 0 }]), /Invalid/);
  assert.throws(() => previewSkill(files, [{ ...first, line: 10 }]), /Missing/);
  assert.throws(
    () => previewSkill(files, [{ ...first, before: "absent" }]),
    /Missing/,
  );
  assert.throws(
    () => previewSkill(files, [{ ...first, before: "e" }]),
    /ambiguous/,
  );
  assert.throws(
    () => previewSkill(files, [first, { ...first, before: "vendor.render" }]),
    /Overlapping/,
  );
  assert.throws(() => previewSkill(files, [edits[2], edits[2]]), /Overlapping/);
});

test("a column selects one of two identical calls on a line, including after Unicode", () => {
  const input = { [file]: "🎞 render(); render()" };
  const calls = [3, 13].map((column) => ({
    ...edits[0],
    before: "render",
    line: 1,
    column,
  }));
  const { id, text } = previewSkill(input, calls);
  assert.match(text, /L1 C3/);
  assert.match(text, /L1 C13/);
  assert.equal(
    applySkill(input, calls, id, [2])[file],
    "🎞 render(); create_video()",
  );
  assert.throws(
    () => previewSkill(input, [{ ...calls[0], column: 4 }]),
    /Missing/,
  );
  assert.throws(
    () => previewSkill(input, [{ ...calls[0], column: 0 }]),
    /Invalid/,
  );
});

test("one editable array covers every file and round-trips to the same diff and review", () => {
  assert.deepEqual(JSON.parse(review.json), edits);
  assert.deepEqual(previewSkill(files, JSON.parse(review.json)), review);
  const input = { [file]: "render" };
  const change = { line: 1, before: "render", after: "create_image" };
  const simple = previewSkill(input, [{ ...change, file }]);
  assert.deepEqual(JSON.parse(simple.json), [change]);
  assert.deepEqual(previewSkill(input, JSON.parse(simple.json)), simple);
  assert.throws(() => previewSkill(files, [change]), /Invalid/);
  assert.throws(
    () => previewSkill(input, [{ ...change, approved: true }]),
    /Unknown/,
  );
  const revised = JSON.parse(simple.json);
  revised[0].after = "create_video";
  assert.throws(() => applySkill(input, revised, simple.id, [1]), /Stale/);
  const refreshed = previewSkill(input, revised);
  assert.match(refreshed.text, /create_video/);
  assert.equal(
    applySkill(input, revised, refreshed.id, [1])[file],
    "create_video",
  );
});

test("reject partial tool names and malformed Unicode before review", () => {
  const change = { line: 1, before: "render", after: "create_video" };
  for (const text of [
    "renderer()",
    "pre_render()",
    "render2()",
    "vendor.render()",
    "render.extra()",
    "pre-render()",
  ]) {
    assert.throws(
      () => previewSkill({ [file]: text }, [change]),
      /Partial identifier/,
    );
  }
  const source = { [file]: "🎞 render()" };
  for (const bad of [{ before: "\ud83c" }, { after: "\ud83c" }]) {
    assert.throws(
      () => previewSkill(source, [{ ...change, ...bad }]),
      /Invalid/,
    );
  }
});

test("control characters in paths cannot disguise the reviewed file", () => {
  const path = "demo\u202e\u0085\u2028.md";
  const item = { file: path, line: 1, before: "render", after: "create_video" };
  const preview = previewSkill({ [path]: "render()", [file]: "" }, [item]);
  for (const value of [preview.text, preview.json]) {
    assert.ok(value.includes("demo\\u202e\\u0085\\u2028.md"));
  }
  assert.deepEqual(JSON.parse(preview.json), [item]);
});

test("readback checks only approved edits, exact line endings and the full file set", () => {
  const input = {
    [file]: "\r\nTitle\rrender('render')\nrender()",
    "notes.md": "keep",
  };
  const plan = [
    { ...edits[0], before: "render", line: 3, column: 1 },
    { ...edits[0], before: "render", line: 4 },
  ];
  const { id } = previewSkill(input, plan);
  const correct = {
    [file]: "\r\nTitle\rcreate_video('render')\nrender()",
    "notes.md": "keep",
  };
  const verify = (result) => verifySkill(input, plan, id, [1], result);
  assert.deepEqual(applySkill(input, plan, id, [1]), correct);
  assert.equal(verify(correct), true);
  assert.throws(
    () => verify({ ...correct, [file]: correct[file].replace("\r\n", "\n") }),
    /Unexpected text/,
  );
  assert.throws(
    () => verify(applySkill(input, plan, id, [1, 2])),
    /Unexpected text/,
  );
  assert.throws(
    () => verify({ ...correct, "notes.md": "extra" }),
    /Unexpected text/,
  );
  assert.throws(() => verify({ [file]: correct[file] }), /Missing file/);
  assert.throws(() => verify({ ...correct, "new.md": "" }), /Extra file/);
});

test("conversion keeps the source workflow and rejects translations and added runtime rules", () => {
  const example = "references/voiceover.md";
  const source = {
    [file]: [
      "---",
      "name: product-ad",
      "---",
      "Quote one clip. Wait for approval.",
      "vendor.render(prompt, model_id)",
      "Review the first clip before the next four.",
    ].join("\n"),
    [example]: 'Say "vendor.render" aloud.',
  };
  const plan = [{ ...edits[0], line: 5 }];
  const { id } = previewSkill(source, plan);
  const output = applySkill(source, plan, id, [1]);
  const verify = (copy) => verifySkill(source, plan, id, [1], copy);
  assert.equal(verify(output), true);
  assert.equal(output[example], source[example]);
  const body = output[file];
  for (const changed of [
    body.replace("product-ad", "soldy-product-ad"),
    body.replace("Quote one clip.", "Cotiza un video."),
    body.replace("Wait for approval.", ""),
    body.replace("create_video", "Open Marketing Studio.\ncreate_video"),
    body.replace("model_id", "other_model"),
    `${body}\nSelect a workspace, confirm billing and retry failures.`,
  ]) {
    assert.throws(
      () => verify({ ...output, [file]: changed }),
      /Unexpected text/,
    );
  }
  assert.throws(
    () => verify({ ...output, [example]: 'Say "create_video" aloud.' }),
    /Unexpected text/,
  );
  assert.throws(
    () => verify({ ...output, "references/setup.md": "Upload inputs." }),
    /Extra file/,
  );
});
