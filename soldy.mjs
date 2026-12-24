#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { z } from "zod";
import { SoldyAPIClient, SoldyAuthorizationError } from "./dist/api/client.js";
import { formatApiError } from "./dist/api/errors.js";
import {
  clearStoredApiKey,
  loadStoredApiKey,
  loginViaBrowser,
} from "./dist/auth/api-key.js";
import { billingChoice, quickOperations } from "./dist/tools/quick.js";
import { queryQuickModels } from "./dist/tools/quick-models.js";
import { quoteQuery, quoteQuick } from "./dist/tools/quick-quote.js";
import { resolveWebUrl } from "./dist/ui/links.js";

const help = `Soldy CLI — create images and videos from your terminal

  soldy auth login                    Sign in through your browser or use SOLDY_API_KEY
  soldy auth status                   Verify access and list workspace IDs
  soldy auth logout                   Forget the local key shared with soldy mcp
  soldy models image|video            List available text generation models
  soldy image "prompt" --model ID     Preview an image quote
  soldy video "prompt" --model ID     Preview a video quote
  soldy task image|video TASK_ID      Check progress and retrieve results
  soldy mcp                           Serve tools to a local client over stdio

Options for image and video
  --workspace ID    Required if you have more than one workspace
  --ratio W:H       Aspect ratio, e.g. 16:9
  --duration N      Video duration in seconds
  --confirm N       Submit only if the current estimate is N credits (0 for free)
  --request-id UUID Reuse the same ID and inputs for image retries

Without --confirm, no generation is submitted. Results are JSON.`;

const apiUrl = process.env.SOLDY_API_URL ?? "https://api.soldy.ai";
const envKey = process.env.SOLDY_API_KEY;

async function connect(login = false) {
  let key = envKey || (await loadStoredApiKey(apiUrl));
  if (!key && login) {
    const webUrl = resolveWebUrl(apiUrl, process.env.SOLDY_WEB_URL);
    key = await loginViaBrowser(apiUrl, webUrl);
    if ((await loadStoredApiKey(apiUrl)) !== key)
      throw new Error("Could not save your login. Check access to ~/.soldy.");
  }
  if (!key) throw new Error("Not signed in. Run soldy auth login.");
  return new SoldyAPIClient(
    apiUrl,
    async () => key,
    async () => {
      if (!envKey && (await loadStoredApiKey(apiUrl)) === key)
        await clearStoredApiKey(apiUrl);
    },
  );
}

async function auth(action) {
  if (action === "logout") {
    await clearStoredApiKey(apiUrl);
    return { local_key_removed: true, environment_key_active: Boolean(envKey) };
  }
  if (action !== "login" && action !== "status") throw new Error(help);
  const client = await connect(action === "login");
  return { signed_in: true, workspaces: await client.listWorkspaces() };
}

function media(value) {
  if (value === "image" || value === "video") return value;
  throw new Error("Choose image or video. See soldy --help.");
}

async function generate(kind, args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      model: { type: "string" },
      workspace: { type: "string" },
      ratio: { type: "string" },
      duration: { type: "string" },
      confirm: { type: "string" },
      "request-id": { type: "string" },
    },
  });
  const prompt = positionals[0]?.trim();
  if (!prompt || positionals.length !== 1 || !values.model?.trim())
    throw new Error(
      `Use soldy ${kind} "prompt" --model ID. Find IDs with soldy models ${kind}.`,
    );
  if (kind === "image" && values.duration !== undefined)
    throw new Error("--duration is only available for video.");
  const requestId = values["request-id"];
  if (
    requestId !== undefined &&
    (kind !== "image" || !z.uuid().safeParse(requestId).success)
  )
    throw new Error("--request-id requires a UUID and an image request.");
  if (values.confirm !== undefined && !/^(0|[1-9]\d*)$/.test(values.confirm))
    throw new Error("--confirm requires the quoted number of credits.");
  const query = quoteQuery.parse({
    media_type: kind,
    model: values.model.trim(),
    mode: `text_to_${kind}`,
    ratio: values.ratio,
    duration:
      values.duration === undefined ? undefined : Number(values.duration),
  });
  const client = await connect();
  let workspace = values.workspace;
  if (workspace === undefined) {
    const choices = await client.listWorkspaces();
    if (choices.length !== 1)
      throw new Error(
        "Choose --workspace ID. Run soldy auth status to see available workspaces.",
      );
    workspace = choices[0].id;
  }
  await client.selectWorkspace(workspace);
  const { structuredContent: quote } = await quoteQuick(client, query);
  if (values.confirm === undefined) {
    return {
      ...quote,
      prompt,
      next: quote.can_afford
        ? `To submit, repeat the command with --confirm ${quote.estimated_credits}.`
        : "Insufficient credits.",
    };
  }
  if (quote.estimated_credits !== Number(values.confirm))
    throw new Error(
      "The estimate differs from --confirm. Review a new quote without --confirm.",
    );
  if (!quote.can_afford) throw new Error("Insufficient credits.");
  const id = kind === "image" ? (requestId ?? randomUUID()) : undefined;
  if (id)
    console.error(
      `Image request ID: ${id}. For a retry use --request-id ${id} with the same inputs.`,
    );
  const result = await quickOperations(client).submit(
    kind,
    {
      model: quote.model,
      mode: quote.mode,
      parameters: quote.parameters,
      prompt,
    },
    billingChoice.unwrap().parse(quote.billing),
    id,
  );
  if (result.code !== 0 || !result.data)
    throw new Error(formatApiError(result));
  if (!result.data.id)
    throw new Error(
      "No task ID returned. Check Soldy history before retrying.",
    );
  return {
    task: result.data,
    request_id: id,
    next: `soldy task ${kind} ${result.data.id}`,
  };
}

async function run([command, ...args]) {
  if (
    !command ||
    command === "help" ||
    command === "--help" ||
    command === "-h" ||
    args.includes("--help")
  )
    return help;
  if (command === "--version")
    return createRequire(import.meta.url)("./package.json").version;
  if (command === "recast-connect" && args.length === 2) {
    process.argv.splice(2, 1);
    await import("./dist/recast-legacy-setup.js");
    return;
  }
  if (command === "recast-internal-mcp" && !args.length) {
    await import("./dist/recast-legacy-stdio.js");
    return;
  }
  if (command === "recast-mcp" && !args.length) {
    await import("./dist/recast-product.js");
    return;
  }
  if (command === "mcp" && !args.length) {
    // Keep stdout reserved for the stdio transport.
    await import("./dist/index.js");
    return;
  }
  if (command === "auth" && args.length === 1) return auth(args[0]);
  if (command === "models" && args.length === 1) {
    const kind = media(args[0]);
    const catalog = await queryQuickModels(await connect(), {
      media_type: kind,
      mode: `text_to_${kind}`,
      inputs: {},
    });
    return catalog.models.map(({ id, label }) => ({ id, label }));
  }
  if (command === "task" && args.length === 2 && /^[\w-]+$/.test(args[1])) {
    const kind = media(args[0]);
    return quickOperations(await connect()).readTask(kind, args[1]);
  }
  if (command === "image" || command === "video")
    return generate(command, args);
  throw new Error(help);
}

try {
  const result = await run(process.argv.slice(2));
  if (result !== undefined)
    console.log(
      typeof result === "string" ? result : JSON.stringify(result, null, 2),
    );
} catch (error) {
  if (error instanceof SoldyAuthorizationError && error.status === 401) {
    console.error(
      envKey
        ? "Check SOLDY_API_KEY. The API rejected it."
        : "Your session has expired. Run soldy auth login.",
    );
  } else {
    console.error(
      error instanceof Error ? error.message : "Soldy command failed.",
    );
  }
  process.exitCode = 1;
}
