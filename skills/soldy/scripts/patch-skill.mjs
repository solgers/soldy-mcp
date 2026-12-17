import { createHash } from "node:crypto";

// Pure host-side operations on original UTF-8 text. The host verifies model
// compatibility, collects the user's choices and controls all file access.
// The host identifies actual calls and matches targets against the live tools.
// Reject free text, insertions and deletions even in edited proposals.
const toolName = /^[\w-]+(?:\.[\w-]+)*$/u;

function review(files, edits) {
  const ranges = new Map();
  const paths = Object.keys(files).sort();
  const singleFile = paths.length === 1 ? paths[0] : undefined;
  const lines = new Map();
  for (const path of paths) {
    if (typeof files[path] !== "string" || /\p{Cs}/u.test(files[path]))
      throw new Error("Expected well-formed text files");
  }
  if (!Array.isArray(edits)) throw new Error("Expected an array of edits");
  const rows = edits.map((edit, index) => {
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
      !toolName.test(before) ||
      !toolName.test(after) ||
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
    const seen = ranges.get(file) ?? [];
    if (
      seen.some((r) => start === r.start || (start < r.end && end > r.start))
    ) {
      throw new Error("Overlapping edits");
    }
    seen.push({ start, end });
    ranges.set(file, seen);
    return { number: index + 1, file, line, column, start, end, before, after };
  });
  const source = paths.map((file) => [file, files[file]]);
  const id = createHash("sha256")
    .update(JSON.stringify([source, rows]))
    .digest("hex");
  return { id, rows, singleFile };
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
  const { id, rows, singleFile } = review(files, edits);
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
