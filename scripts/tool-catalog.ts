import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import ts from "typescript";
import type { ClientAuthOptions } from "../server/api/client.js";
import { createServer } from "../server/server.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "docs/tools.md");
const absoluteLinks = process.argv.includes("--absolute-links");
const sources = new Map<string, { path: string; line: number }>();

function scan(folder: string) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) scan(path);
    else if (path.endsWith(".ts")) {
      const source = ts.createSourceFile(
        path,
        readFileSync(path, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node: ts.Node) {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ["registerTool", "tool"].includes(node.expression.name.text)
        ) {
          const name = node.arguments[0];
          if (name && ts.isStringLiteral(name)) {
            if (sources.has(name.text))
              throw new Error(`Duplicate registration: ${name.text}`);
            sources.set(name.text, {
              path,
              line:
                source.getLineAndCharacterOfPosition(node.getStart(source))
                  .line + 1,
            });
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
}
scan(resolve(root, "server/tools"));

const modes: Array<{ name: string; auth: ClientAuthOptions }> = [
  { name: "API Key / stdio", auth: {} },
  {
    name: "WorkOS HTTP",
    auth: { bearer: true, requireWorkspaceSelection: true },
  },
  {
    name: "绑定工作区 HTTP",
    auth: {
      bearer: true,
      authorizedWorkspace: { id: "wsp_catalog", name: "Catalog" },
    },
  },
];
const catalogs: Array<{ name: string; tools: Tool[] }> = [];
for (const mode of modes) {
  // Discovery only. No tool handler, API request or generation is executed.
  const { server } = createServer(
    "http://api.invalid",
    async () => "catalog-only",
    undefined,
    undefined,
    mode.auth,
  );
  const client = new Client({ name: "tool-catalog", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor ? { cursor } : undefined);
      tools.push(...result.tools);
      cursor = result.nextCursor;
    } while (cursor);
    catalogs.push({ name: mode.name, tools });
  } finally {
    await client.close();
    await server.close();
  }
}
const all = new Map(
  catalogs.flatMap((c) => c.tools.map((tool) => [tool.name, tool])),
);
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}
function visibility(tool: Tool) {
  const ui = record(tool._meta?.ui);
  if (Array.isArray(ui.visibility)) return ui.visibility.join(" + ");
  return tool._meta?.["openai/widgetAccessible"] === true
    ? "model + app"
    : "model（未显式声明卡片权限）";
}
function link(name: string) {
  const source = sources.get(name);
  if (!source) throw new Error(`Registration source missing for ${name}`);
  const path = absoluteLinks
    ? `${source.path}:${source.line}`
    : `${relative(dirname(output), source.path)}#L${source.line}`;
  return `[${relative(root, source.path)}:${source.line}](<${path}>)`;
}
function group(tool: Tool) {
  const path = sources.get(tool.name)?.path ?? "";
  if (path.includes("/marketing/")) return "Marketing Studio 与 Hooks";
  if (path.includes("/recast/")) return "Recast Studio";
  if (path.includes("/assets/")) return "素材与人物";
  if (path.endsWith("/quick.ts")) return "Quick Generator";
  return "工作区与其他";
}
const purposes: Record<string, string> = {
  list_marketing_templates: "读取已发布广告模板、素材要求和默认设置",
  show_marketing_presets: "打开广告模板卡片，选中后进入创作面板",
  open_marketing_studio: "打开并预填广告创作面板",
  quote_marketing_generation: "校验广告配置并取得限时积分报价",
  generate_marketing_video: "按用户确认的报价提交一次广告生成",
  get_marketing_generation: "查询广告任务、费用和结果，展示成片",
  get_studio_generation_status:
    "读取 Marketing 或 Recast 任务状态及可用结果，不打开卡片",
  list_marketing_generations: "分页读取广告生成历史",
  list_hook_presets: "读取开场数据，按模板标注或筛选兼容项",
  show_hook_presets: "展示 Hook 卡片，选中后进入兼容的广告面板",
  show_recast_showcases: "展示已发布复刻样片，默认每组三个",
  show_recast_video_upload: "附件不可读时打开 Recast 原片选择器",
  upload_recast_video_part: "卡片分段上传原片并导入当前工作区",
  import_recast_video: "沿用对话附件、本地文件或 HTTPS 视频作为复刻原片",
  get_recast_reference: "查询原片导入进度和可用模板 ID",
  quote_recast_generation: "按原片与替换素材取得真实积分报价",
  generate_recast_video: "按用户确认的报价提交一次复刻生成",
  get_recast_generation: "按复刻任务 ID 查询状态、费用和结果",
  list_studio_materials: "分页浏览上传图片或成功生成的图片",
  upload_studio_material: "接收卡片上传的图片字节并返回素材引用",
  product_upload_images: "上传本地商品图，返回可访问的图片链接",
  product_parse_url: "解析商品页面中的信息和素材，不创建商品",
  product_create: "创建可复用的商品库对象",
  product_update: "更新已有商品库对象",
  product_delete: "删除商品库对象",
  avatar_search: "搜索已有 Avatar 或按 ID 读取人物及可用于生成的引用",
  avatar_upload: "上传本地人物图并创建用户 Avatar",
  list_workspaces: "读取当前授权组织下可访问的工作区",
  select_workspace: "选择连接使用的工作区，不跨越授权组织",
  image_generate: "直接提交图片生成，可能消耗积分",
  video_generate: "直接提交视频生成，可能消耗积分",
  list_quick_models: "按图片或视频查询可用模型与参数",
  get_quick_task: "读取指定任务的状态并展示生成结果",
  list_quick_tasks: "按媒体类型分页浏览生成历史",
  retry_quick_task: "重试符合条件的终态任务，可能产生新的积分消耗",
  delete_quick_task: "软删除指定的终态任务记录",
  get_quick_task_lineage: "查看任务的历次重试记录",
};
const lines = [
  "# Soldy MCP Tool 清单",
  "",
  "此页从当前本地源码启动 MCP，实际执行 `tools/list` 生成；描述为注册原文，未改写。没有调用业务接口，也没有创建付费任务。客户端已建立的旧连接、线上部署可能仍是旧清单。",
  "",
  "点击每个工具的「实现」链接可跳到注册函数，继续向下即为输入参数和执行回调。`model` 表示 Agent 可调用，`app` 表示卡片可调用；实际权限还受当前客户端及服务端认证限制。",
  "",
  "| 连接方式 | 已注册工具数 |",
  "| --- | ---: |",
  ...catalogs.map((c) => `| ${c.name} | ${c.tools.length} |`),
  "",
  "HTTP 使用 OAuth 授权。只有本地 stdio 提供读取本机文件路径的上传工具。绑定工作区的连接需要重新授权才能切换工作区。",
  "",
  "卡片与 Agent 共用报价、生成和查询工具；图片上传 `upload_studio_material` 和原片分段上传 `upload_recast_video_part` 仅对卡片开放。绑定工作区 HTTP 暂不注册 Marketing 生成、素材库及商品／Avatar 管理工具，以下逐项注明。",
];
for (const category of [
  "Marketing Studio 与 Hooks",
  "Recast Studio",
  "Quick Generator",
  "素材与人物",
  "工作区与其他",
]) {
  const tools = [...all.values()].filter((t) => group(t) === category);
  lines.push(
    "",
    `## ${category}（${tools.length}）`,
    "",
    "| Tool | 用途 | 调用范围 | 实现 |",
    "| --- | --- | --- | --- |",
  );
  for (const tool of tools)
    lines.push(
      `| \`${tool.name}\` | ${purposes[tool.name] ?? tool.title ?? "见下方描述"} | ${visibility(tool)} | ${link(tool.name)} |`,
    );
  for (const tool of tools) {
    const ui = record(tool._meta?.ui);
    const resource = ui.resourceUri ?? tool._meta?.["openai/outputTemplate"];
    const required = tool.inputSchema.required ?? [];
    const parameters = Object.keys(tool.inputSchema.properties ?? {});
    lines.push(
      "",
      `### ${tool.name}`,
      "",
      `**实现：** ${link(tool.name)}`,
      "",
      `**注册范围：** ${catalogs
        .filter((c) => c.tools.some((t) => t.name === tool.name))
        .map((c) => c.name)
        .join("；")}`,
      "",
      `**调用范围：** ${visibility(tool)}`,
      "",
      "**Description 原文：**",
      "",
      tool.description ?? "（未注册描述）",
      "",
      `**输入：** ${parameters.length ? parameters.map((key) => `\`${key}\`${required.includes(key) ? "（必填）" : "（可选）"}`).join("、") : "无"}`,
    );
    if (resource) lines.push("", `**界面资源：** \`${resource}\``);
    if (tool.annotations)
      lines.push(
        "",
        `**Annotations：** \`${JSON.stringify(tool.annotations)}\``,
      );
  }
}
lines.push(
  "",
  "## 本次移除与替代",
  "",
  "| 旧入口 | 当前入口／原因 |",
  "| --- | --- |",
  "| `seedance_generate` | `quote_marketing_generation` → `generate_marketing_video` |",
  "| `plan_video_ad` | 拆成实际需要的模板、Hook、素材查询；界面用 `show_marketing_presets` |",
  "| `estimate_marketing_generation` | `quote_marketing_generation` 同时校验配置与报价 |",
  "| `get_seedance_task`、`get_seedance_share_link` | `get_marketing_generation` 返回状态、结果和分享链接 |",
  "| `submit_recast_generation` | 统一使用 `generate_recast_video`，传入用户批准的积分 |",
  "| `preview_credit_confirmation` | 删除零积分演示，使用实际报价确认流程 |",
  "| `list_video_ad_templates`、`list_video_ad_hooks`、`list_seedance_history` | 改名为 `list_marketing_templates`、`list_hook_presets`、`list_marketing_generations` |",
  "| `import_recast_showcase` | 替换为接收真实视频链接的 `import_recast_video`；已发布样片直接使用其模板 ID |",
  "| `image_list_models`、`video_list_models` | `list_quick_models`，传入 `media_type` |",
  "| `image_get_task`、`video_get_task` | `get_quick_task`，传入 `media_type` |",
  "| `image_list_tasks`、`video_list_tasks` | `list_quick_tasks`，传入 `media_type` |",
  "| `image_retry_task`、`video_retry_task` | `retry_quick_task`，传入 `media_type` |",
  "| `image_delete_task`、`video_delete_task` | `delete_quick_task`，传入 `media_type` |",
  "| `image_get_lineage`、`video_get_lineage` | `get_quick_task_lineage`，传入 `media_type` |",
  "| `avatar_select` | `avatar_search({avatar_id})` 精确读取；按条件搜索时结果也带素材引用 |",
  "",
  "Quick 模型生成、历史／重试／删除／版本链，以及商品与 Avatar 管理是仍有独立用途的能力，保留。未保留旧名称别名；外部工作流需要按此表迁移并重新连接。",
  "",
  "## 刷新此清单",
  "",
  "```sh",
  "cd services/mcp",
  "bun run scripts/tool-catalog.ts --absolute-links",
  "```",
  "",
  "省略 `--absolute-links` 生成适合仓库浏览的相对源码链接；当前绝对路径用于在 Codex 内打开源码。",
  "",
);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, lines.join("\n"));
console.log(
  JSON.stringify({
    output,
    uniqueTools: all.size,
    modes: catalogs.map((c) => ({ name: c.name, count: c.tools.length })),
  }),
);
