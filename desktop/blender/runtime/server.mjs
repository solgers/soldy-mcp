#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod/v4";
import { blender, ffmpeg } from "./binary.mjs";
import { options } from "./cli.mjs";
import { model, modelTool } from "./model.mjs";
import {
  assetPath,
  assets,
  liveStep,
  operate,
  operations,
} from "./operations.mjs";
import manifest from "./package.json" with { type: "json" };
import {
  download,
  downloadSchema,
  search,
  searchSchema,
} from "./polyhaven.mjs";
import {
  configureProject,
  project,
  projectTools,
  selection,
  selectProject,
} from "./project.mjs";
import { live, session, sessionTool, view } from "./session.mjs";
import { names, offlineGuide } from "./skills.mjs";

const config = options(process.argv.slice(2));
configureProject(config.output, config.project);
mkdirSync(config.output, { recursive: true, mode: 0o700 });
const guide = offlineGuide();
const registry = new Map();
const empty = z.strictObject({});
function add(name, description, schema, handler) {
  registry.set(name, {
    tool: { name, description, inputSchema: z.toJSONSchema(schema) },
    handler: (args) => handler(schema.parse(args)),
  });
}
const status = () => ({
  version: manifest.version,
  edit: config.edit,
  python: config.python,
  blender: {
    installed: !!blender,
    canBuild: !!(config.edit && blender && ffmpeg),
    projectSelected: !!selection().source,
    ready: !!(selection().source && blender && ffmpeg),
    mode: "background",
  },
  ffmpeg: !!ffmpeg,
  revision: selection().revision,
});
add(
  "desktop_status",
  "Report local dependencies, revision and permissions.",
  empty,
  status,
);
add(
  "blender_health",
  "Verify a fresh Blender process and report adapter settings.",
  empty,
  async () => ({ ...status(), factory: await session({ action: "check" }) }),
);
add(
  "blender_list_skills",
  "List built-in offline Soldy guides.",
  empty,
  () => names,
);
add(
  "blender_get_skill",
  "Read one bundled command by name, optionally with a leading slash.",
  z.strictObject({ command: z.string().regex(/^\/?[a-z0-9-]+$/) }),
  ({ command }) => {
    const key = command.replace(/^\//, "");
    if (!names.includes(key)) throw Error("Unknown local guide");
    return guide[key];
  },
);
add(
  "blender_search_assets",
  "Search --assets locally by default. Explicit source polyhaven fetches the public catalog and matches English terms locally. Credit Poly Haven in results. Type and limit apply online.",
  searchSchema,
  (args) =>
    args.source === "local" ? assets(config.assets, args.query) : search(args),
);
if (config.edit)
  add(
    "blender_download_asset",
    "Download a Poly Haven ID into --assets. Credit Poly Haven. Pass returned args plus current revision (and mesh name for textures) to the indicated tool.",
    downloadSchema,
    (args) => download(config.assets, args),
  );
add(
  "blender_open_project",
  "Select a trusted .blend by filename inside --assets. Existing copies are retained.",
  z.strictObject({ file: z.string().regex(/\.blend$/i) }),
  ({ file }) => selectProject(assetPath(config.assets, file)),
);
add(
  "blender_live_addon",
  "Locate the shipped Live addon for manual installation.",
  empty,
  () => ({ path: join(import.meta.dirname, "soldy_live.py") }),
);
if (config.edit) {
  const shared = z.string().regex(/^soldy-live-[a-z0-9_-]{8}$/);
  add(
    "blender_live_inspect",
    "Inspect an explicitly edit-enabled Blender window. Returns up to 200 objects or one named object plus the live revision.",
    z.strictObject({
      session: shared,
      name: z.string().min(1).max(128).optional(),
    }),
    (args) => live({ ...args, action: "inspect" }),
  );
  add(
    "blender_live_edit",
    "Apply one undoable change directly in the authorized visible window. Supply the exact session and live revision. Does not save. Inspect after errors.",
    z.strictObject({
      session: shared,
      revision: z.string().regex(/^[0-9a-f]{32}$/),
      step: liveStep,
    }),
    (args) => live({ ...args, action: "edit" }),
  );
  add(
    "blender_viewport",
    "Orient a shared 3D viewport.",
    z.strictObject({
      session: z.string(),
      axis: z.enum(["FRONT", "BACK", "LEFT", "RIGHT", "TOP", "BOTTOM"]),
    }),
    ({ session, axis }) => view(session, axis),
  );
  add(
    "blender_screenshot",
    "Capture the shared 3D viewport area, including its sidebar.",
    z.strictObject({ session: z.string() }),
    ({ session }) => view(session, "capture"),
  );
}
registry.set(sessionTool.name, {
  tool: sessionTool,
  handler: async (args) => {
    if (!config.edit && ["launch", "snapshot"].includes(args.action))
      throw Error("Requires --edit");
    return session(args);
  },
});
for (const t of projectTools) {
  if (t.name !== "inspect_project" && (!config.edit || !ffmpeg)) continue;
  const name = `blender_${t.name.replaceAll("-", "_")}`;
  registry.set(name, {
    tool: { ...t, name },
    handler: (args) => project(t.name, args),
  });
}
if (config.edit && ffmpeg)
  registry.set(modelTool.name, {
    tool: modelTool,
    handler: (args) => model(args, config.output),
  });
if (config.edit)
  add(
    "blender_copy_asset",
    "Copy an operator-selected local asset into a new output directory.",
    z.strictObject({ file: z.string() }),
    ({ file }) => {
      const source = assetPath(config.assets, file);
      const path = join(
        mkdtempSync(join(config.output, "asset-")),
        basename(source),
      );
      copyFileSync(source, path);
      return { path };
    },
  );
const jobs = new Map();
let busy = false;
let recording;
let last = [];
add(
  "blender_record",
  "Record successful native edits for later reuse as a batch.",
  z.strictObject({ action: z.enum(["start", "stop", "show"]) }),
  ({ action }) => {
    if (action === "start") {
      if (recording) throw Error("Already recording");
      recording = [];
    }
    if (action === "stop") {
      if (!recording) throw Error("Not recording");
      last = recording;
      recording = undefined;
    }
    return { active: !!recording, steps: recording ?? last };
  },
);
add(
  "blender_job_status",
  "Poll an asynchronous operation on this connection.",
  z.strictObject({ job_id: z.string().uuid() }),
  ({ job_id }) => {
    if (!jobs.has(job_id)) throw Error("Unknown or expired job");
    return jobs.get(job_id);
  },
);
for (const t of operations) {
  if ((t.write && !config.edit) || (t.op === "execute" && !config.python))
    continue;
  add(`blender_${t.op}`, t.description, t.schema, async (args) => {
    const task = async () => {
      const result = await operate(t, args, config);
      if (
        recording &&
        t.write &&
        !["new_project", "execute", "save_project"].includes(t.op)
      ) {
        const { revision, async: background, ...fields } = args;
        const steps = t.op === "batch" ? args.steps : [{ op: t.op, ...fields }];
        recording.push(...steps);
      }
      return result;
    };
    if (!args.async) return task();
    const job_id = randomUUID();
    if (jobs.size >= 32) jobs.delete(jobs.keys().next().value);
    const job = { job_id, operation: t.op, state: "running" };
    jobs.set(job_id, job);
    task()
      .then(
        (result) => Object.assign(job, { state: "completed", result }),
        (e) => Object.assign(job, { state: "failed", error: e.message }),
      )
      .finally(() => {
        busy = false;
      });
    return { ...job };
  });
}
const server = new Server(
  { name: "soldy-blender", version: manifest.version },
  {
    capabilities: { tools: {} },
    instructions:
      "Use blender_get_skill for offline guides. Inspect the selected revision before writing. Use copies by default. Only use blender_live_edit for explicit in-window requests after blender_live_inspect. Never overwrite source files. Poll asynchronous work before another change. Never execute unreviewed code.",
  },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Array.from(registry.values(), (x) => x.tool),
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const entry = registry.get(params.name);
  if (!entry) throw Error("Tool unavailable in this profile");
  const lock = ![
    "blender_job_status",
    "blender_list_skills",
    "blender_get_skill",
    "desktop_status",
  ].includes(params.name);
  if (lock && busy) throw Error("Blender is busy. Poll the active job.");
  if (lock) busy = true;
  let pending = false;
  try {
    const response = await entry.handler(params.arguments ?? {});
    pending = !!response?.job_id && response?.state === "running";
    const content = [
      {
        type: "text",
        text:
          typeof response === "string" ? response : JSON.stringify(response),
      },
    ];
    if (
      [
        "blender_screenshot",
        "blender_render",
        "blender_look",
        "blender_job_status",
      ].includes(params.name)
    ) {
      const images =
        response.images ??
        (["look", "render"].includes(response.operation)
          ? response.result?.images
          : undefined) ??
        [];
      for (const path of images)
        content.push({
          type: "image",
          mimeType: "image/png",
          data: readFileSync(path).toString("base64"),
        });
    }
    return { content };
  } finally {
    if (lock && !pending) busy = false;
  }
});
await server.connect(new StdioServerTransport());
