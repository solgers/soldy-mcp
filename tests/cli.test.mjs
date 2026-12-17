import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../soldy.mjs", import.meta.url));

test("DeepSeek starts the same CLI version that ships the bundle", async () => {
  const root = new URL("../", import.meta.url);
  const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
  assert.equal(pkg.name, "@soldy_ai/cli");
  assert.deepEqual(pkg.bin, { soldy: "./soldy.mjs" });
  const config = await readFile(new URL(pkg.dsh.bundle.patch, root), "utf8");
  assert.ok(
    config.includes(`args: ['--yes', '${pkg.name}@${pkg.version}', 'mcp']`),
  );
});

test("the CLI can start the customer stdio server", async (t) => {
  const client = new Client({ name: "cli-test", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "mcp"],
      env: {
        SOLDY_API_KEY: "fixture-key",
        SOLDY_API_URL: "http://127.0.0.1:1",
      },
    }),
  );
  const { tools } = await client.listTools();
  assert.ok(tools.some((tool) => tool.name === "get_marketing_templates"));
  assert.ok(!tools.some((tool) => tool.name === "list_candidates"));
  const skill = await client.callTool({ name: "load_skill", arguments: {} });
  assert.ok(!skill.isError);
});

test("CLI verifies access and requires approval of a fresh quote", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "soldy-cli-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const submissions = [];
  const workspaces = [
    { id: "w1", name: "Demo" },
    { id: "w2", name: "Shop" },
  ];
  let balance = 20;
  const api = createServer(async (req, res) => {
    const path = req.url.split("?")[0].replace("/api/v1/public/", "");
    if (req.headers["x-api-key"] !== "fixture-key")
      return res.writeHead(401).end();
    const [kind] = path.split("/");
    let data;
    if (path === "workspace/list") data = workspaces;
    else if (path === "credits/wallet") data = { total_balance: balance };
    else if (path === "project/quick-offer")
      data = req.url.includes("media=video")
        ? { campaign: "demo", mode: "free_generation" }
        : {};
    else if (path === "image/models" || path === "video/models")
      data = [
        {
          id: "demo",
          label: "Demo",
          provider: "demo",
          modes: [`text_to_${kind}`],
          params:
            kind === "image"
              ? []
              : [{ key: "duration", type: "int", min: 4, max: 8 }],
        },
      ];
    else if (path.endsWith("/estimate")) data = 8;
    else if (path.endsWith("/generate")) {
      let body = "";
      for await (const chunk of req) body += chunk;
      submissions.push(JSON.parse(body));
      data = { id: "demo-task", status: "pending" };
    } else if (path === "project/image/task/demo-task")
      data = { id: "demo-task", status: "completed" };
    else return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: 0, data }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());
  const env = {
    HOME: home,
    USERPROFILE: home,
    SOLDY_API_URL: `http://127.0.0.1:${api.address().port}`,
  };
  const run = (...args) =>
    exec(process.execPath, [cli, ...args], { env, timeout: 10000 });
  const read = async (...args) => JSON.parse((await run(...args)).stdout);
  assert.match((await run("--help")).stdout, /soldy auth login/);
  await assert.rejects(run("auth", "status"), /Not signed in/);
  env.SOLDY_API_KEY = "fixture-key";
  assert.deepEqual((await read("auth", "login")).workspaces, workspaces);
  assert.deepEqual(await read("models", "image"), [
    { id: "demo", label: "Demo" },
  ]);
  const image = ["image", "red shoes", "--model", "demo"];
  await assert.rejects(run(...image), /--workspace/);
  image.push("--workspace", "w2");
  const quote = await read(...image);
  assert.equal(quote.estimated_credits, 8);
  assert.equal(quote.submitted, false);
  await assert.rejects(run(...image, "--confirm", "0"), /estimate differs/);
  await assert.rejects(run(...image, "--confirm", ""), /quoted number/);
  balance = 0;
  await assert.rejects(run(...image, "--confirm", "8"), /Insufficient credits/);
  assert.equal(submissions.length, 0);
  balance = 20;
  const approved = await read(...image, "--confirm", "8");
  assert.equal(approved.next, "soldy task image demo-task");
  assert.equal(submissions[0].workspace_id, "w2");
  assert.equal(submissions[0].quick_generation_context.use_credits, true);
  assert.equal(submissions[0].idempotency_key, `mcp:${approved.request_id}`);
  assert.equal((await read("task", "image", "demo-task")).status, "completed");
  workspaces.pop();
  const video = ["video", "blue shoes", "--model", "demo", "--duration", "6"];
  assert.equal((await read(...video)).estimated_credits, 0);
  assert.equal(submissions.length, 1);
  await read(...video, "--confirm", "0");
  assert.equal(submissions[1].parameters.duration, 6);
  assert.equal(submissions[1].quick_generation_context.offer_campaign, "demo");
  assert.equal(submissions[1].quick_generation_context.use_credits, undefined);
  assert.equal(submissions.length, 2);
  env.SOLDY_API_KEY = "rejected-fixture";
  const folder = join(home, ".soldy");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "credentials.json");
  const stored = { [env.SOLDY_API_URL]: { api_key: "expired-fixture" } };
  await writeFile(file, JSON.stringify(stored));
  await assert.rejects(run("auth", "status"), /Check SOLDY_API_KEY/);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), stored);
  delete env.SOLDY_API_KEY;
  await assert.rejects(
    run("auth", "status"),
    /session has expired.*soldy auth login/,
  );
  await assert.rejects(run("auth", "status"), /Not signed in/);
});
