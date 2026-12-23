import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// ClawHub ships a standalone bundle. Source checkouts and the installed CLI
// use the same parser from the MCP server. Never import from the input skill.
const bundled = new URL("./skill-input.mjs", import.meta.url);
const source = new URL("../../../server/tools/skill-input.ts", import.meta.url);
async function loadParser() {
  if (existsSync(bundled)) return import(bundled.href);
  if (existsSync(source)) {
    if (process.versions.bun) return import(source.href);
    const { tsImport } = await import("tsx/esm/api");
    return tsImport(source.href, import.meta.url);
  }
  return import("../../../dist/tools/skill-input.js");
}
const { decodeHTML, validSkillMedia, validSkillQuery } = await loadParser();

// Pure host-side operations on original UTF-8 text. The host verifies model
// compatibility, collects the user's choices and controls all file access.
// The host identifies actual calls and matches targets against the live tools.
// Reject free text and arbitrary rewrites even in edited proposals.
const toolName = /^[\w-]+(?:\.[\w-]+)*$/u;

// The host identifies actual calls and named tool instructions. Never scan
// prompts or execute source text. Match only capabilities on the live server.
const platformTools = new Map(
  Object.entries({
    get_preset_instructions: "load_skill",
    models_get: "get_models",
    models_list: "get_models",
    "uploads[0].media_id": "upload_ticket",
    "results[0].media_id": "upload_complete",
    list_voices: "get_audio_voices",
    media_upload: "upload_ticket",
    media_confirm: "upload_complete",
    media_upload_and_confirm: "upload_material",
    generate_image: "create_image",
    generate_image_batch: "create_image_batch",
    generate_video: "create_video",
    generate_video_batch: "create_video_batch",
    generate_audio: "create_audio",
    generate_audio_batch: "create_audio_batch",
    estimate_image_cost: "get_quote",
    estimate_video_cost: "get_quote",
    estimate_audio_cost: "get_quote",
  }),
);

// Work on a detection copy. URL parsing strips ASCII tabs and newlines,
// including those introduced by HTML entities or other nested encodings.
function urlText(text) {
  let decoded = text.replace(/[\t\r\n]/gu, "");
  for (let pass = 0; ; pass++) {
    const next = decodeHTML(decoded)
      .replace(/\\([nrt\\])/gu, (_, code) => (code === "\\" ? "\\" : ""))
      .replace(/\\u([\da-f]{4})/giu, (_, hex) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      )
      .replace(/%([\da-f]{2})/giu, (_, hex) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      )
      .replace(/[\t\r\n]/gu, "");
    if (next === decoded) return decoded;
    if (pass === 4) return;
    decoded = next;
  }
}

// The output includes untouched files, even when only one edit is approved.
// Scan the entire file before collecting sites, and again for manual edits.
function signedReference(files) {
  for (const [file, text] of Object.entries(files)) {
    const decoded = urlText(text);
    if (decoded === undefined)
      return {
        file,
        line: 1,
        reason: "Resolve nested encoding before checking for signed URLs",
      };
    const match =
      /[?&](?:[\w-]+-)?(?:signature|sig|token|auth_key|credential|access_token|ossaccesskeyid|awsaccesskeyid)=/iu.exec(
        decoded,
      );
    if (!match) continue;
    // Resolve the diagnostic location only after blocking the whole file.
    let offset = match.index;
    let line = 1;
    for (const part of text.split(/\r\n?|\n/u)) {
      offset -= (urlText(part) ?? part).length;
      if (offset < 0) break;
      line++;
    }
    return {
      file,
      line,
      reason:
        "Replace the signed URL with a stable media reference before conversion",
    };
  }
}

// Remove only string metadata at the agreed paths. Keep every remaining
// literal byte-for-byte, including escaped JSON inside a prompt. Reparse to
// reject ambiguous positions rather than deleting a similarly named field.
function mediaCall(tool, target, body, args) {
  const batch = tool.endsWith("_batch");
  const field = batch ? "requests" : "params";
  if (Object.keys(args).some((k) => k !== field && k !== "context")) return;
  const rows = batch ? args.requests : [{ index: 0, params: args.params }];
  if (!Array.isArray(rows) || !rows.length || rows.length > 6) return;
  const media = tool.split("_")[1];
  let renameModels = 0;
  delete args.context;
  for (const row of rows) {
    if (!row || !Object.hasOwn(row, "params")) return;
    const p = row.params;
    if (
      !p ||
      typeof (p.model ?? p.model_id) !== "string" ||
      (p.model ?? p.model_id) === "auto" ||
      typeof p.prompt !== "string" ||
      [
        "ref",
        "folder_id",
        "quote_ref",
        "get_cost",
        "continue_usage_limit",
        "use_unlim",
        "use_credits",
        "use_free_gens",
        "use_free_upscale",
        "use_case",
        "billing",
        "confirmed",
        "request_id",
      ].some((key) => Object.hasOwn(p, key))
    )
      return;
    if (
      p.medias !== undefined &&
      (!Array.isArray(p.medias) ||
        p.medias.some(
          (m) => !m || m.role === "ref_element" || typeof m.value === "string",
        ))
    )
      return;
    if (media === "audio" && Object.hasOwn(p, "model_id")) {
      if (Object.hasOwn(p, "model")) return;
      p.model = p.model_id;
      delete p.model_id;
      renameModels++;
    }
    delete p.run_id;
    delete p.preset_session_id;
  }
  if (!validSkillMedia(media, args)) return;
  let stripped = body
    .replace(
      /("(?:context|run_id|preset_session_id)"\s*:\s*"(?:\\.|[^"\\])*"\s*,?)|"(?:\\.|[^"\\])*"/gu,
      (token, metadata) => (metadata ? "" : token),
    )
    .replace(/"(?:\\.|[^"\\])*"|,(?=\s*(?:\}|$))/gu, (token) =>
      token === "," ? "" : token,
    );
  if (renameModels) {
    // Match whole JSON strings so quoted keys in prompt text stay intact.
    stripped = stripped.replace(
      /("model_id")(?=\s*:)|"(?:\\.|[^"\\])*"/gu,
      (token, key) => {
        if (!key) return token;
        renameModels--;
        return '"model"';
      },
    );
    if (renameModels !== 0) return;
  }
  if (!isDeepStrictEqual(JSON.parse(`{${stripped}}`), args)) return;
  const prefix = target === "get_quote" ? `"media_type":"${media}",` : "";
  return `${target}({${prefix}${stripped}})`;
}

const ticketTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mov: "video/quicktime",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
};

function exampleArgs(body) {
  // The only unquoted keys accepted in the abbreviated examples are these.
  const fields = body.replace(
    /"(?:\\.|[^"\\])*"|\b(?:type|media_ids?|file_size|filename|content_type|files|model_id|model|aspect_ratio|media_type|preset|source|voice_id|page|page_size|query)(?=\s*:)/gu,
    (key) => (key.startsWith('"') ? key : JSON.stringify(key)),
  );
  return JSON.parse(`{${fields}}`);
}

function uploadCall(tool, body) {
  const args = exampleArgs(body);
  if (tool === "media_confirm") {
    if (
      !["image", "audio", "video"].includes(args.type) ||
      Object.keys(args).length !== 2
    )
      return;
    if (
      args.media_id === "<media_id>" ||
      (Array.isArray(args.media_ids) &&
        args.media_ids.length === 1 &&
        args.media_ids[0] === "<media_id>")
    )
      return 'upload_complete({"upload_id":"<upload_id>"})';
    return;
  }
  const single =
    Array.isArray(args.files) &&
    args.files.length === 1 &&
    Object.keys(args).length === 1;
  const file = single ? args.files[0] : args;
  if (
    !file ||
    Object.keys(file).some(
      (k) => !["file_size", "filename", "content_type"].includes(k),
    )
  )
    return;
  const { filename, file_size, content_type } = file;
  if (
    typeof filename !== "string" ||
    !/^[\w.-]+\.\w+$/u.test(filename) ||
    filename.length > 255 ||
    !Number.isSafeInteger(file_size) ||
    file_size <= 0
  )
    return;
  const mime = ticketTypes[filename.split(".").at(-1).toLowerCase()];
  if (
    typeof mime !== "string" ||
    (content_type !== undefined && mime !== content_type)
  )
    return;
  const limit = mime.startsWith("image/")
    ? 8
    : mime.startsWith("video/")
      ? 400
      : 100;
  if (file_size > limit * 1024 * 1024) return;
  if (
    !single &&
    !content_type &&
    /^\s*filename\s*:\s*"[\w.-]+"\s*,\s*file_size\s*:\s*[1-9]\d*\s*$/u.test(
      body,
    )
  )
    return `upload_ticket({${body.replace("filename", "file_name")}})`;
  return `upload_ticket(${JSON.stringify({ file_name: filename, file_size })})`;
}

// Closed rewrites for complete, host-selected examples. Keep values and
// formatting intact. A ticket UUID and a confirmed library ID are distinct.
function convertCall(source) {
  if (source === "uploads[0].media_id") return "uploads[0].upload_id";
  if (source === "results[0].media_id") return "results[0]";
  const match = /^(\w+)\(\{([^\r\n]*)\}\)$/u.exec(source);
  if (!match) return;
  const [, tool, body] = match;
  const target = platformTools.get(tool);
  if (!target) return;
  if (
    tool === "media_confirm" &&
    /^\s*type\s*:\s*"(?:image|audio|video)"\s*,\s*media_id\s*$/u.test(body)
  )
    return "upload_complete({upload_id:media_id})";
  if (
    tool === "media_upload_and_confirm" &&
    /^\s*(?:"type"|type)\s*:\s*"(image|audio|video)"\s*,\s*(?:"file"|file)\s*:\s*(?!(?:null|true|false|undefined)\s*$)[a-zA-Z_]\w*\s*$/u.test(
      body,
    )
  )
    return `upload_material({${body.replace("type", "media_type")}})`;
  try {
    if (target === "get_quote" || tool.startsWith("generate_"))
      return mediaCall(tool, target, body, JSON.parse(`{${body}}`));
    if (tool === "media_confirm" || tool === "media_upload")
      return uploadCall(tool, body);
    if (validSkillQuery(tool, exampleArgs(body)))
      return target + source.slice(tool.length);
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
}

// Sites use the same one-based line and Unicode column as previewSkill.
// Select complete calls whenever arguments are present.
export function planPlatformEdits(files, sites, availableTools) {
  const blocked = signedReference(files);
  if (blocked)
    return {
      ...previewSkill(files, []),
      edits: [],
      gaps: [blocked],
      mentions: [],
    };
  const live = new Set(availableTools);
  const edits = [];
  const gaps = [];
  for (const site of sites) {
    const { before } = site;
    const tool = before.split("(", 1)[0];
    const target = platformTools.get(tool);
    const after = convertCall(before) ?? (before === tool ? target : undefined);
    if (!live.has(target) || !after) {
      gaps.push({
        ...site,
        reason: !target
          ? "no equivalent"
          : !live.has(target)
            ? "tool unavailable"
            : tool === "media_upload"
              ? "verify basename, MIME and exact byte count after rendering"
              : "check parameters",
      });
      continue;
    }
    edits.push({ ...site, after });
  }
  const checked = review(files, edits, gaps);
  const preview = formatPreview(checked);
  // Review hints only. A mention (especially a prohibition) is not an edit.
  // Do not expose run identifiers, voice IDs, prompt text or signed URLs.
  const mentions = [];
  const keys =
    /\b(?:run_id|preset_session_id|folder_id|quote_ref|continue_usage_limit|use_free_gens|use_credits|use_unlim|use_free_upscale|get_cost|ref_element|use_case|speech_rate|pitch_rate|loudness_rate|media_ids)\b/gu;
  for (const [file, text] of Object.entries(files)) {
    for (const [i, line] of text.split(/\r\n?|\n/u).entries()) {
      for (const key of new Set(line.match(keys)))
        mentions.push({ file, line: i + 1, key });
    }
  }
  return { ...preview, edits: checked.accepted, gaps, mentions };
}

// Inspect only the host-selected name's immediate continuation. Never
// interpret the source or scan quoted examples for candidate tools.
function hasArguments(suffix) {
  let rest = suffix.trimStart();
  while (rest.startsWith("/*") || rest.startsWith("//")) {
    const comment = /^(?:\/\*.*?\*\/|\/\/[^\r\n]*)/su.exec(rest);
    if (!comment) return true;
    rest = rest.slice(comment[0].length).trimStart();
  }
  if (rest.startsWith("?.")) rest = rest.slice(2).trimStart();
  return rest.startsWith("(") && !rest.slice(1).trimStart().startsWith(")");
}

function review(files, edits, gaps) {
  const ranges = new Map();
  const paths = Object.keys(files).sort();
  const singleFile = paths.length === 1 ? paths[0] : undefined;
  const lines = new Map();
  for (const path of paths) {
    if (typeof files[path] !== "string" || /\p{Cs}/u.test(files[path]))
      throw new Error("Expected well-formed text files");
  }
  if (!Array.isArray(edits)) throw new Error("Expected an array of edits");
  if (edits.length && signedReference(files))
    throw new Error("Cannot convert a skill containing a signed URL");
  const rows = [];
  const accepted = [];
  for (const edit of edits) {
    const { file = singleFile, line, column, before, after } = edit;
    if (
      Object.keys(edit).some(
        (key) => !["file", "line", "column", "before", "after"].includes(key),
      )
    )
      throw new Error("Unknown edit field");
    if (
      typeof file !== "string" ||
      !file ||
      !Object.hasOwn(files, file) ||
      !Number.isSafeInteger(line) ||
      line < 1 ||
      typeof before !== "string" ||
      typeof after !== "string" ||
      (!(toolName.test(before) && toolName.test(after)) &&
        convertCall(before) !== after) ||
      before === after
    )
      throw new Error("Invalid edit");
    // Match each original line once. Keep exact offsets through CRLF, CR and LF.
    if (!lines.has(file)) {
      lines.set(
        file,
        Array.from(
          files[file].matchAll(/(?:^|(?<=\n)|(?<=\r)(?!\n))[^\r\n]*/g),
          (match) => ({ text: match[0], start: match.index }),
        ),
      );
    }
    const sourceLine = lines.get(file)[line - 1];
    if (!sourceLine) throw new Error("Missing source line");
    const current = sourceLine.text;
    let offset = current.indexOf(before);
    if (column !== undefined) {
      const chars = Array.from(current);
      if (
        !Number.isSafeInteger(column) ||
        column < 1 ||
        column > chars.length + 1
      )
        throw new Error("Invalid source column");
      offset = chars.slice(0, column - 1).join("").length;
      if (!current.startsWith(before, offset))
        throw new Error("Missing text at column");
    } else if (offset < 0 || offset !== current.lastIndexOf(before)) {
      throw new Error("Missing or ambiguous original text");
    }
    // "render" cannot silently become a patch to "renderer" or "pre_render".
    if (
      /[\w$.@/-]/.test(current[offset - 1] ?? "") ||
      /^(?:[\w$/-]|\.[\w-])/.test(current.slice(offset + before.length))
    ) {
      throw new Error("Partial identifier. Match the complete name.");
    }
    const start = sourceLine.start + offset;
    const end = start + before.length;
    // Check the original source for every tool, even in hand-edited proposals.
    // Only a standalone name or an empty argument list permits a bare rename.
    if (toolName.test(before) && hasArguments(files[file].slice(end))) {
      const reason = "Select the full tool call for parameter validation";
      if (!gaps) throw new Error(reason);
      gaps.push({ file, line, column, before, reason });
      continue;
    }
    const seen = ranges.get(file) ?? [];
    if (
      seen.some((r) => start === r.start || (start < r.end && end > r.start))
    ) {
      throw new Error("Overlapping edits");
    }
    seen.push({ start, end });
    ranges.set(file, seen);
    accepted.push(edit);
    rows.push({
      number: rows.length + 1,
      file,
      line,
      column,
      start,
      end,
      before,
      after,
    });
  }
  const source = paths.map((file) => [file, files[file]]);
  const id = createHash("sha256")
    .update(JSON.stringify([source, rows]))
    .digest("hex");
  return { id, rows, singleFile, accepted };
}

// Quote each literal so whitespace, embedded line breaks and fake diff rows
// cannot silently change the boundaries of an item.
function literal(value, spaces) {
  return JSON.stringify(value, null, spaces).replace(
    /[\p{Cf}\u0085\u2028\u2029]/gu,
    (ch) =>
      ch
        .split("")
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
        .join(""),
  );
}

export function previewSkill(files, edits) {
  return formatPreview(review(files, edits));
}

function formatPreview({ id, rows, singleFile }) {
  const editable = rows.map(({ file, line, column, before, after }) => ({
    file: singleFile ? undefined : file,
    line,
    column,
    before,
    after,
  }));
  const text = rows
    .map(({ number, file, line, column, before, after }) =>
      [
        `#${number} ${literal(file)} L${line}${column ? ` C${column}` : ""}`,
        `- ${literal(before)}`,
        `+ ${literal(after)}`,
      ].join("\n"),
    )
    .join("\n\n");
  return { id, text, json: literal(editable, 2) };
}

export function applySkill(files, edits, reviewedId, approved) {
  const { id, rows } = review(files, edits);
  if (id !== reviewedId) throw new Error("Stale review");
  if (
    !Array.isArray(approved) ||
    !approved.length ||
    approved.some((n) => !Number.isSafeInteger(n) || n < 1 || n > edits.length)
  ) {
    throw new Error("Expected approved edit numbers");
  }
  const result = { ...files };
  const selected = rows.filter((r) => approved.includes(r.number));
  for (const { file, start, end, after } of selected.sort(
    (a, b) => b.start - a.start,
  )) {
    result[file] =
      result[file].slice(0, start) + after + result[file].slice(end);
  }
  if (signedReference(result)) throw new Error("Cannot copy a signed URL");
  return result;
}

// Compare what the host actually read back, including paths and untouched files.
export function verifySkill(files, edits, reviewedId, approved, outputFiles) {
  const expected = applySkill(files, edits, reviewedId, approved);
  for (const file of Object.keys(expected)) {
    if (!Object.hasOwn(outputFiles, file))
      throw new Error(`Missing file ${literal(file)}`);
    if (outputFiles[file] !== expected[file])
      throw new Error(`Unexpected text in ${literal(file)}`);
  }
  for (const file of Object.keys(outputFiles)) {
    if (!Object.hasOwn(expected, file))
      throw new Error(`Extra file ${literal(file)}`);
  }
  return true;
}
