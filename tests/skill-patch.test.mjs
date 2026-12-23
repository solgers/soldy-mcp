import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applySkill,
  planPlatformEdits,
  previewSkill,
  verifySkill,
} from "../skills/soldy/scripts/patch-skill.mjs";

const file = "SKILL.md";
const files = Object.freeze({
  [file]:
    "\uFEFFTitle  \r\nvendor.render with model_id\r\nvendor.render with prompt\r\n",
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
      "\uFEFFTitle  \r\ncreate_video with model_id\r\nvendor.render with prompt\r\n",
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
    [file]: "\r\nTitle\rrender with 'render'\nrender()",
    "notes.md": "keep",
  };
  const plan = [
    { ...edits[0], before: "render", line: 3, column: 1 },
    { ...edits[0], before: "render", line: 4 },
  ];
  const { id } = previewSkill(input, plan);
  const correct = {
    [file]: "\r\nTitle\rcreate_video with 'render'\nrender()",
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
      "Use vendor.render with prompt and model_id",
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

test("review tool, receipt and exact argument edits together", () => {
  const calls = [
    "get_preset_instructions",
    'media_upload({filename:"bag.png",file_size:123})',
    "uploads[0].media_id",
    'media_confirm({type:"image",media_id:"<media_id>"})',
    'media_upload_and_confirm({type:"video",file:attachment})',
    'estimate_audio_cost({"params":{"model":"demo","prompt":"say media_upload","voice_id":"local","voice_type":"preset"}})',
  ];
  const source = { [file]: calls.join("\r\n") };
  const sites = calls.map((before, i) => ({ before, line: i + 1 }));
  const plan = planPlatformEdits(source, sites, [
    "load_skill",
    "upload_ticket",
    "upload_complete",
    "upload_material",
    "get_quote",
  ]);
  assert.deepEqual(plan.gaps, []);
  const reviewed = JSON.parse(plan.json);
  const copy = applySkill(source, reviewed, plan.id, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(copy[file].split("\r\n"), [
    "load_skill",
    'upload_ticket({file_name:"bag.png",file_size:123})',
    "uploads[0].upload_id",
    'upload_complete({"upload_id":"<upload_id>"})',
    'upload_material({media_type:"video",file:attachment})',
    'get_quote({"media_type":"audio","params":{"model":"demo","prompt":"say media_upload","voice_id":"local","voice_type":"preset"}})',
  ]);
  assert.equal(
    verifySkill(source, reviewed, plan.id, [1, 2, 3, 4, 5, 6], copy),
    true,
  );
  reviewed[5].after = reviewed[5].after.replace("say media_upload", "pay now");
  assert.throws(() => previewSkill(source, reviewed), /Invalid edit/);
});

test("omit unavailable, ambiguous and unsafe platform calls", () => {
  const calls = [
    "get_presets",
    "generate_video",
    "sandbox_exec",
    'media_upload({filename:"later.mp4",content_type:"video/mp4"})',
    'media_confirm({type:"image",media_id:"foreign"})',
    'estimate_audio_cost({"params":{"model":"music","prompt":"song"}})',
    'estimate_video_cost({"params":{"model":"a","prompt":"go","use_unlim":true}})',
  ];
  const plan = planPlatformEdits(
    { [file]: calls.join("\n") },
    calls.map((before, i) => ({ before, line: i + 1 })),
    ["get_quote", "upload_ticket", "upload_complete"],
  );
  assert.deepEqual(plan.edits, []);
  assert.equal(plan.gaps.length, calls.length);
  assert.deepEqual(plan.mentions, [{ file, line: 7, key: "use_unlim" }]);
});

function previewCalls(calls) {
  return planPlatformEdits(
    { [file]: calls.join("\n") },
    calls.map((before, i) => ({ before, line: i + 1 })),
    [
      "get_quote",
      "create_image",
      "create_video_batch",
      "upload_complete",
      "upload_ticket",
    ],
  );
}

test("limit platform metadata removal to validated call fields without reprinting prompts", () => {
  const prompt = JSON.stringify(
    'Keep "run_id":"original", }, context and \\slashes',
  );
  const params = `"model":"gpt_image_2",  "prompt":${prompt}`;
  const calls = [
    'generate_image({"context":"trace","params":{"run_id":"a",' +
      params +
      ',"preset_session_id":"b"}})',
    'estimate_image_cost({"params":{' +
      params +
      ',"run_id":"a","preset_session_id":"b"},"context":"trace"})',
    'generate_video_batch({"requests":[{"index":7,"params":{"model":"demo","prompt":"one","run_id":"a"}},{"index":3,"params":{"prompt":"two","model":"demo"}}]})',
  ];
  const plan = previewCalls(calls);
  assert.deepEqual(plan.gaps, []);
  assert.deepEqual(
    plan.edits.map((edit) => edit.after),
    [
      `create_image({"params":{${params}}})`,
      `get_quote({"media_type":"image","params":{${params}}})`,
      'create_video_batch({"requests":[{"index":7,"params":{"model":"demo","prompt":"one"}},{"index":3,"params":{"prompt":"two","model":"demo"}}]})',
    ],
  );
});

test("leave billing decisions, unresolved media and misplaced fields for review", () => {
  const calls = [
    ...[
      '"use_credits":false',
      '"use_free_upscale":true',
      '"quote_ref":"ref"',
      '"context":"keep"',
      '"medias":[{"role":"image","value":"foreign"}]',
      '"run_id":{"ref":"a"}',
      '"nested":{"preset_session_id":"keep"}',
    ].map(
      (field) =>
        'generate_image({"params":{"model":"demo","prompt":"go",' +
        field +
        "}})",
    ),
    'generate_video_batch({"requests":[{"index":2,"params":{"model":"a","prompt":"go"}},{"index":2,"params":{"model":"b","prompt":"go"}}]})',
  ];
  assert.equal(previewCalls(calls).gaps.length, calls.length);
});

test("distinguish ticket ids from confirmed media inputs and check bytes and MIME", () => {
  const plan = previewCalls([
    'media_upload({"file_size":41,"content_type":"image/png","filename":"a.png"})',
    'media_upload({files:[{filename:"a.mov",file_size:82}]})',
    'media_confirm({media_ids:["<media_id>"],type:"video"})',
    'media_confirm({type:"image",media_id})',
    "results[0].media_id",
    'media_upload({filename:"a.png",file_size:42,content_type:"image/jpeg"})',
    'media_upload({filename:"a.png",file_size:8388609})',
    'media_upload({filename:"a.zip",file_size:20})',
    'media_confirm({media_ids:["<media_id>","<media_id>"],type:"image"})',
  ]);
  assert.deepEqual(
    plan.edits.map((edit) => edit.after),
    [
      'upload_ticket({"file_name":"a.png","file_size":41})',
      'upload_ticket({"file_name":"a.mov","file_size":82})',
      'upload_complete({"upload_id":"<upload_id>"})',
      "upload_complete({upload_id:media_id})",
      "results[0]",
    ],
  );
  assert.equal(plan.gaps.length, 4);
});

test("ticket confirmation keeps the local binding when renaming the field", () => {
  const source = {
    [file]:
      'const media_id = uploads[0].media_id\nmedia_confirm({type:"image",media_id})',
  };
  const plan = planPlatformEdits(
    source,
    [
      { file, line: 1, column: 18, before: "uploads[0].media_id" },
      { file, line: 2, before: 'media_confirm({type:"image",media_id})' },
    ],
    ["upload_ticket", "upload_complete"],
  );
  assert.deepEqual(plan.gaps, []);
  assert.equal(
    applySkill(source, plan.edits, plan.id, [1, 2])[file],
    "const media_id = uploads[0].upload_id\nupload_complete({upload_id:media_id})",
  );
});

test("signed references block the whole copy without echoing source in diagnostics", () => {
  for (const query of [
    "X-Amz-Signature=private-marker",
    "x-goog-signature=private-marker",
    "se=tomorrow&sig=private-marker",
    "Signature=private-marker&Key-Pair-Id=test",
    "token=private-marker",
    String.raw`v=2\u0026%73ig=private-marker`,
  ]) {
    const call = `generate_image({"params":{"model":"demo","prompt":"go","medias":[{"role":"image","value":{"url":"https://example.invalid/a?${query}"}}]}})`;
    const source = { [file]: "models_list", "refs/example.md": call };
    const sites = [
      { file, line: 1, before: "models_list" },
      { file: "refs/example.md", line: 1, before: call },
    ];
    const plan = planPlatformEdits(source, sites, [
      "create_image",
      "get_models",
    ]);
    assert.equal(plan.gaps[0]?.file, "refs/example.md");
    assert.equal(plan.gaps[0]?.line, 1);
    assert.match(plan.gaps[0].reason, /signed/i);
    assert.doesNotMatch(
      JSON.stringify(plan),
      /private-marker|example\.invalid/,
    );
    assert.deepEqual(plan.edits, []);
    const manual = [{ ...sites[0], after: "get_models" }];
    assert.throws(() => previewSkill(source, manual), /signed/i);
    assert.throws(() => applySkill(source, manual, plan.id, [1]), /signed/i);
  }
  const safe =
    'generate_image({"params":{"model":"demo","prompt":"go","medias":[{"role":"image","value":{"url":"https://example.invalid/a?width=12"}}]}})';
  assert.equal(previewCalls([safe]).edits.length, 1);
});

test("converted speech calls satisfy Soldy's strict audio inputs", async () => {
  const { tsImport } = await import("tsx/esm/api");
  const { audioFields, audioBatchFields } = await tsImport(
    "../server/tools/audio/input.ts",
    import.meta.url,
  );
  const params = {
    model_id: "demo",
    prompt: 'Keep "model_id": "voice"',
    voice_id: "local",
    voice_type: "preset",
  };
  const body = JSON.stringify({ params });
  const requests = [
    { index: 7, params },
    { index: 3, params: { ...params, model: "other", model_id: undefined } },
  ];
  const calls = [
    `estimate_audio_cost(${body})`,
    `generate_audio(${body})`,
    `generate_audio_batch(${JSON.stringify({ requests })})`,
  ];
  const plan = planPlatformEdits(
    { [file]: calls.join("\n") },
    calls.map((before, i) => ({ before, line: i + 1 })),
    ["get_quote", "create_audio", "create_audio_batch"],
  );
  assert.deepEqual(plan.gaps, []);
  const [quote, create, batch] = plan.edits.map(({ after }) =>
    JSON.parse(after.slice(after.indexOf("(") + 1, -1)),
  );
  assert.equal(quote.media_type, "audio");
  for (const args of [quote, create]) {
    const { request } = audioFields(args);
    assert.equal(request.model, "demo");
    assert.equal(request.text, params.prompt);
  }
  assert.deepEqual(
    audioBatchFields(batch.requests).map(({ model, index }) => [model, index]),
    [
      ["demo", 7],
      ["other", 3],
    ],
  );
  const conflict = JSON.stringify({ params: { ...params, model: "other" } });
  assert.equal(
    previewCalls([`estimate_audio_cost(${conflict})`]).gaps.length,
    1,
  );
});

test("an encoded signature in an untouched HTML asset blocks an unrelated edit", () => {
  const edit = { file, line: 1, before: "models_list", after: "get_models" };
  for (const reference of [
    "&#38;Signature=",
    "&#x26;Signature=",
    "&amp;Sign&#97;ture&equals;",
    "&amp;#38;%53ignature=",
    "&\nsig=",
    "&amp;\r\nSignature=",
    "&#38;Si\tgnature=",
    "&amp;&NewLine;Sig&#x9;nature=",
    "&amp;%0A%73ig=",
    "&Signa\\nture=",
    "&s\\rig=",
    "&S\\tignature=",
    "&amp;Si\\\\ngnature=",
    "&amp;%7\n3ig=",
  ]) {
    const source = {
      [file]: edit.before,
      "assets/page.html": `<body>\n<img src="https://example.invalid/a?v=1${reference}private-marker">`,
    };
    const plan = planPlatformEdits(
      source,
      [{ file, line: 1, before: edit.before }],
      ["get_models"],
    );
    assert.equal(plan.gaps[0]?.file, "assets/page.html");
    assert.equal(plan.gaps[0]?.line, 2);
    assert.equal(plan.edits.length, 0);
    assert.doesNotMatch(
      JSON.stringify(plan),
      /private-marker|example\.invalid/,
    );
    assert.throws(() => previewSkill(source, [edit]), /signed/i);
    assert.throws(() => applySkill(source, [edit], plan.id, [1]), /signed/i);
  }
});

test("unsupported media settings stay gaps in quotes, creation and batches", () => {
  const speech = {
    model: "demo",
    prompt: "hello",
    voice_id: "local",
    voice_type: "preset",
  };
  const music = { ...speech, kind: "music" };
  const unsupported = [
    `estimate_audio_cost(${JSON.stringify({ params: music })})`,
    `generate_audio(${JSON.stringify({ params: { ...speech, speech_rate: 1.2 } })})`,
    `generate_audio_batch(${JSON.stringify({
      requests: [
        { index: 2, params: speech },
        { index: 3, params: music },
      ],
    })})`,
    'generate_image({"params":{"model":"demo","prompt":"photo","medias":[{"role":"image","value":{"media_id":"foreign"}}]}})',
    'estimate_video_cost({"params":{"model":"demo","prompt":"clip","medias":[{"role":"end_image","value":{"url":"https://example.invalid/end"}}]}})',
  ];
  const tools = [
    "get_quote",
    "create_image",
    "create_audio",
    "create_audio_batch",
  ];
  const plan = planPlatformEdits(
    { [file]: unsupported.join("\n") },
    unsupported.map((before, i) => ({ before, line: i + 1 })),
    tools,
  );
  assert.equal(plan.gaps.length, unsupported.length);
  assert.deepEqual(plan.edits, []);
  const before = unsupported[0];
  const after = before.replace(
    "estimate_audio_cost({",
    'get_quote({"media_type":"audio",',
  );
  assert.throws(
    () => previewSkill({ [file]: before }, [{ before, after, line: 1 }]),
    /Invalid edit/,
  );
});

test("a name-only site cannot bypass validation of a literal media call", () => {
  const before = "generate_image_batch";
  const files = {
    [file]: `${before}({"requests":[\n  {"index":"<K>"}\n]})\nUse ${before}`,
  };
  const sites = [
    { before, line: 1 },
    { before, line: 4 },
  ];
  const plan = planPlatformEdits(files, sites, ["create_image_batch"]);
  assert.equal(plan.gaps[0].line, 1);
  assert.equal(plan.edits.length, 1);
  assert.equal(plan.edits[0].line, 4);
  assert.throws(
    () => previewSkill(files, [{ ...sites[0], after: "create_image_batch" }]),
    /full tool call/,
  );
  const copy = applySkill(files, plan.edits, plan.id, [1]);
  assert.ok(copy[file].endsWith("Use create_image_batch"));
});

test("parameterized tools require whole-call review at planning and approval", () => {
  for (const [before, after, args] of [
    ["media_upload", "upload_ticket", '({filename:"a.png",file_size:42})'],
    ["media_confirm", "upload_complete", '({type:"image",media_id})'],
    ["media_upload_and_confirm", "upload_material", " (attachment)"],
    ["get_preset_instructions", "load_skill", '({"preset":"/demo"})'],
    ["models_get", "get_models", "(model_id)"],
    ["models_list", "get_models", " \r\n(\nfilters\n)"],
    ["list_voices", "get_audio_voices", "(page=2)"],
    ["estimate_video_cost", "get_quote", "(settings)"],
    ["generate_audio", "create_audio", "(...args)"],
    ["vendor.render", "create_video", "(prompt)"],
    ["media_upload", "upload_ticket", " /* asset */ (file)"],
    ["media_confirm", "upload_complete", "?.(ticket)"],
  ]) {
    const source = { [file]: before + args };
    const site = { line: 1, before };
    const plan = planPlatformEdits(source, [site], [after]);
    assert.deepEqual(plan.edits, []);
    assert.equal(plan.gaps.length, 1);
    const partial = [{ ...site, after }];
    assert.throws(() => previewSkill(source, partial), /full tool call/);
    assert.throws(
      () => applySkill(source, partial, plan.id, [1]),
      /full tool call/,
    );
  }
});

test("only validated whole calls reach the copy and preserve queries verbatim", () => {
  const valid = [
    'media_upload({filename:"a.png",file_size:42})',
    'get_preset_instructions({"preset": "/demo/references/intro"})',
    'models_get({model_id:"minimax_h3"})',
    'models_list({"type":"image","aspect_ratio":"1:1"})',
    'list_voices({"source":"presets","page_size":16})',
  ];
  const invalid = [
    'get_preset_instructions({"preset":"/demo/../other"})',
    'get_preset_instructions({"preset":"/demo","file":"extra.md"})',
    'models_get({"model_id":"a","model":"b"})',
    'models_list({"type":"audio","aspect_ratio":"1:1"})',
    'list_voices({"page_size":999})',
    'list_voices({source:"cloned",page_size:16})',
    'list_voices({source:"cloned",page:2})',
    'list_voices({source:"cloned",query:"a"})',
    'list_voices({source:"cloned",model:"seed-tts-3.0"})',
    'list_voices({source:"presets",voice_id:"audiovoice_demo"})',
    'list_voices({voice_id:"audiovoice_demo"})',
    'media_upload_and_confirm({type:"image",file:null})',
  ];
  const calls = [...valid, ...invalid];
  const source = { [file]: calls.join("\n") };
  const plan = planPlatformEdits(
    source,
    calls.map((before, i) => ({ before, line: i + 1 })),
    [
      "upload_ticket",
      "load_skill",
      "get_models",
      "get_audio_voices",
      "upload_material",
    ],
  );
  assert.deepEqual(
    plan.gaps.map((gap) => gap.before),
    invalid,
  );
  const copy = applySkill(
    source,
    JSON.parse(plan.json),
    plan.id,
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(copy[file].split("\n"), [
    'upload_ticket({file_name:"a.png",file_size:42})',
    'load_skill({"preset": "/demo/references/intro"})',
    'get_models({model_id:"minimax_h3"})',
    'get_models({"type":"image","aspect_ratio":"1:1"})',
    'get_audio_voices({"source":"presets","page_size":16})',
    ...invalid,
  ]);
});
