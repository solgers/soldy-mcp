/**
 * Soldy MCP smoke test — spawn the built MCP server via stdio and exercise
 * selected read-only tools using a real API key and URL.
 *
 * Run:
 *   SOLDY_API_URL=https://staging-api.soldy.ai SOLDY_API_KEY=xxx \
 *     bun run test:smoke
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Runner } from "./lib/runner.js";

const apiUrl = process.env.SOLDY_API_URL;
const apiKey = process.env.SOLDY_API_KEY;

if (!apiUrl || !apiKey) {
  console.error(
    "Usage: SOLDY_API_URL=<url> SOLDY_API_KEY=<key> bun run test:smoke",
  );
  process.exit(2);
}

const testsDir = fileURLToPath(new URL(".", import.meta.url));
const serverEntry = resolve(testsDir, "..", "dist", "index.js");

console.log(`\n\x1b[1mSoldy MCP smoke test\x1b[0m`);
console.log(`  API:    ${apiUrl}`);
console.log(`  Server: ${serverEntry}\n`);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env: childEnv({
    SOLDY_API_URL: apiUrl,
    SOLDY_API_KEY: apiKey,
  }),
  stderr: "inherit",
});

const client = new Client(
  { name: "soldy-mcp-smoke", version: "0.0.1" },
  { capabilities: {} },
);

const runner = new Runner();

type TextContent = { type: "text"; text: string };
type ToolResult = {
  content?: Array<TextContent | { type: string; [k: string]: unknown }>;
  isError?: boolean;
};

function childEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(extra)) {
    env[key] = value;
  }
  return env;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isToolResult(value: unknown): value is ToolResult {
  if (!isRecord(value)) return false;
  const content = value.content;
  if (content !== undefined && !Array.isArray(content)) return false;
  const isError = value.isError;
  return isError === undefined || typeof isError === "boolean";
}

function templateValue(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const raw = value.value;
  return typeof raw === "string" ? raw : undefined;
}

function firstText(result: ToolResult): string {
  const c = result.content?.find((x): x is TextContent => x.type === "text");
  return c?.text ?? "";
}

async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  if (!isToolResult(res)) {
    throw new Error(`${name} returned an invalid MCP tool result`);
  }
  if (res.isError) {
    throw new Error(firstText(res) || `${name} returned isError`);
  }
  return firstText(res);
}

try {
  await runner.step("connect to MCP server", async () => {
    await client.connect(transport);
  });

  await runner.step("list tools", async () => {
    const { tools } = await client.listTools();
    if (!tools?.length) throw new Error("no tools registered");
    console.log(
      `    → ${tools.length} tools: ${tools
        .map((t) => t.name)
        .slice(0, 10)
        .join(", ")}${tools.length > 10 ? ", ..." : ""}`,
    );
  });

  // ---- Quick Generator ---------------------------------

  await runner.step("get_models (video) (unified registry)", async () => {
    const text = await call("get_models", { media_type: "video" });
    if (!text.includes("seedance-2.0") || !text.includes("kling-2.6")) {
      throw new Error(
        `get_models (video) registry drift: ${text.slice(0, 300)}`,
      );
    }
  });
  await runner.step("get_models (image) (unified registry)", async () => {
    const text = await call("get_models", { media_type: "image" });
    if (!text.includes("gpt-image-2") || !text.includes("gemini")) {
      throw new Error(
        `get_models (image) registry drift: ${text.slice(0, 300)}`,
      );
    }
  });
  for (const media_type of ["video", "image", "audio"]) {
    await runner.step(`get_tasks (${media_type})`, async () => {
      const tasks: unknown = JSON.parse(
        await call("get_tasks", { media_type, page_size: 5 }),
      );
      if (!isRecord(tasks) || !Array.isArray(tasks.items))
        throw new Error(`Missing ${media_type} task list`);
    });
  }
  runner.skip(
    "create_video",
    'spends credits + takes minutes — manual: { model: "kling-2.6", mode: "text_to_video", prompt: "...", parameters: { duration: 5 } }',
  );
  runner.skip(
    "create_image",
    'spends credits + takes minutes — manual: { model: "gpt-image-2", mode: "text_to_image", prompt: "...", parameters: { image_size: "square_hd" } }',
  );

  await runner.step("get_models (audio)", async () => {
    const catalog: unknown = JSON.parse(
      await call("get_models", { media_type: "audio" }),
    );
    if (
      !isRecord(catalog) ||
      !Array.isArray(catalog.models) ||
      !catalog.models.some((m) => m.kind === "speech") ||
      !catalog.models.some((m) => m.kind === "voice_change") ||
      !Array.isArray(catalog.clone_vendors)
    )
      throw new Error("Audio Studio catalog is incomplete");
  });
  runner.skip(
    "create_audio",
    "Requires approval of the current Audio Studio quote.",
  );

  for (const name of [
    "create_image_batch",
    "create_video_batch",
    "create_audio_batch",
  ]) {
    runner.skip(
      name,
      "Each batch submission requires approval and may spend credits.",
    );
  }

  // ---- Marketing Studio (read-only discovery) ---------------------------
  await runner.step("get_marketing_generations", async () => {
    await call("get_marketing_generations", { page: 1, page_size: 5 });
  });
  await runner.step("get_marketing_templates", async () => {
    const parsed: unknown = JSON.parse(
      await call("get_marketing_templates", {}),
    );
    if (!isRecord(parsed) || !Array.isArray(parsed.items))
      throw new Error("Template catalog missing items");
    for (const row of parsed.items) {
      if (
        !isRecord(row) ||
        typeof row.marketing_template_id !== "string" ||
        !isRecord(row.duration_range)
      )
        throw new Error("Published template missing ID or duration rules");
    }
  });
  await runner.step("get_hook_presets", async () => {
    const parsed: unknown = JSON.parse(
      await call("get_hook_presets", { limit: 5 }),
    );
    if (!isRecord(parsed) || !Array.isArray(parsed.presets))
      throw new Error("Hook catalog missing presets");
  });
  runner.skip(
    "create_marketing_video",
    "Requires explicit approval of the displayed estimate; verified with fixture API in mcp-marketing-studio.",
  );

  // ---- Avatar Library (avatar_*) ----------------------------------------

  await runner.step("get_avatars (read-only)", async () => {
    const text = await call("get_avatars", { limit: 5 });
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`get_avatars did not return JSON: ${text.slice(0, 120)}`);
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.items)) {
      throw new Error("get_avatars did not return an items array");
    }
    const avatar = parsed.items.find(
      (item: unknown) => isRecord(item) && isRecord(item.reference),
    );
    if (isRecord(avatar) && typeof avatar.id === "string") {
      const exact = JSON.parse(
        await call("get_avatars", { avatar_id: avatar.id }),
      );
      if (
        !isRecord(exact) ||
        !isRecord(exact.reference) ||
        exact.reference.id !== avatar.id
      )
        throw new Error(
          "Exact avatar lookup did not return the selected reference",
        );
    }
  });
  runner.skip(
    "create_avatar",
    'mutates the avatar library — manual: { file_path: "/path/to/avatar.png" }',
  );

  // ---- Product Library (product_*) --------------------------------------

  runner.skip(
    "upload_material",
    'uploads bytes to object storage — manual: { local_path: "/path/to/product.png", media_type: "image" }',
  );
  runner.skip(
    "parse_product_url",
    'runs a VLM DirectToolCall (may spend credits) — manual: { product_url: "https://..." }',
  );
  runner.skip(
    "create_product / update_product / delete_product",
    'mutate the product library — manual: create_product({ name: "..." }) then update/delete by id',
  );
} finally {
  runner.printSummary();
  try {
    await client.close();
  } catch {
    // ignore
  }
  process.exit(runner.exitCode);
}
