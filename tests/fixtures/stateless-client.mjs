import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { subjectToken } from "./stateless-api.mjs";

const resource = "/api/v1/mcp";
const metadataPath = "/.well-known/oauth-protected-resource/api/v1/mcp";

export function mcpRequest(
  base,
  body,
  extraHeaders = {},
  signal = AbortSignal.timeout(110_000),
) {
  return fetch(base + resource, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      Authorization: `Bearer ${subjectToken}`,
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    signal,
  });
}

async function result(response) {
  const text = await response.text();
  assert.equal(response.status, 200, text);
  if (response.headers.get("content-type")?.startsWith("text/event-stream")) {
    const messages = text
      .split("\n")
      .filter((line) => line.startsWith("data: {"));
    assert(messages.length > 0, text);
    const message = JSON.parse(messages.at(-1).slice(6));
    assert(!message.error, text);
    return message.result;
  }
  const message = JSON.parse(text);
  assert(!message.error, text);
  return message.result;
}

async function toolReply(base, id, name, args) {
  return result(
    await mcpRequest(base, {
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  );
}

export async function call(base, id, name, args) {
  const output = await toolReply(base, id, name, args);
  assert(!output.isError, JSON.stringify(output));
  return output;
}

export function readRecast(base, id, taskId) {
  return call(base, id, "get_studio_generation_status", {
    studio: "recast",
    job_id: taskId,
  });
}

export function fixtureState(fixture) {
  return fetch(`${fixture}/fixture/state`).then((response) => response.json());
}

export async function verifyWorkflow(first, second, fixture) {
  const metadata = await fetch(first + metadataPath);
  assert.equal(metadata.status, 200);
  assert((await metadata.json()).authorization_servers.length > 0);
  const unauthed = await fetch(first + resource, { method: "POST" });
  assert.equal(unauthed.status, 401);
  assert.match(unauthed.headers.get("www-authenticate"), /resource_metadata=/);
  const init = await mcpRequest(first, {
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "pilot", version: "1" },
    },
  });
  assert.equal(init.headers.get("mcp-session-id"), null);
  assert.equal((await result(init)).serverInfo.name, "Soldy AI");
  assert.equal(
    (await mcpRequest(second, { method: "notifications/initialized" })).status,
    202,
  );
  const list = await result(
    await mcpRequest(second, { id: 2, method: "tools/list" }),
  );
  assert(list.tools.some((tool) => tool.name === "upload_complete"));
  assert(
    list.tools.some((tool) => tool.name === "get_studio_generation_status"),
  );
  const stale = await mcpRequest(
    second,
    { id: 3, method: "tools/list" },
    { "Mcp-Session-Id": "retired-session" },
  );
  assert.equal(stale.status, 404);
  await stale.text();
  const eventStream = await fetch(first + resource, {
    headers: {
      Accept: "text/event-stream",
      Authorization: `Bearer ${subjectToken}`,
    },
  });
  assert.equal(eventStream.status, 200);
  assert.match(eventStream.headers.get("content-type"), /text\/event-stream/);
  await eventStream.body.cancel();

  const ticket = await call(first, 4, "upload_ticket", {
    file_name: "pilot.png",
    file_size: 4,
  });
  const { upload_id, parts } = ticket.structuredContent;
  // Send the signed URL's mock equivalent to the fixture, never to GCS.
  assert.equal(new URL(parts[0].url).hostname, "storage.googleapis.com");
  const put = await fetch(`${fixture}/fixture/upload/${upload_id}`, {
    method: parts[0].method,
    headers: parts[0].headers,
    body: "mock",
  });
  assert.equal(put.status, 200);
  const receipt = await call(second, 5, "upload_complete", { upload_id });
  assert.equal(receipt.structuredContent.material.id, "mlib_pilot");
  const task = await readRecast(second, 6, "task_pilot");
  assert.equal(task.structuredContent.status, "succeeded");
  assert.equal(task.structuredContent.job_id, "task_pilot");
}

export async function verifyGenerationReplay(first, second, fixture) {
  const before = await fixtureState(fixture);
  const params = {
    model: "gpt-image-2",
    mode: "image_to_image",
    prompt: "pilot fixture only",
    input_assets: {
      image_urls: [
        { material_id: "mlib_pilot", url: "https://example.test/pilot.png" },
      ],
    },
  };
  const billing = {
    workspace_id: "ws_pilot",
    approved_model: params.model,
    credits: 1,
    use_credits: true,
  };
  const prepared = await toolReply(first, 7, "create_image", {
    params,
    billing,
  });
  assert.equal(prepared.isError, true);
  const { request_id, submitted } = prepared.structuredContent;
  assert.equal(submitted, false);
  assert.match(request_id, /^[0-9a-f-]{36}$/);
  const hosted = await toolReply(first, 8, "create_image", {
    billing,
    request_id,
    params: {
      ...params,
      input_assets: {
        image_urls: ["https://example.test/temporary-reference.png"],
      },
    },
  });
  assert.equal(hosted.isError, true);
  assert.match(hosted.content[0].text, /Save hosted image references/);
  assert.equal(
    (await fixtureState(fixture)).imageRequests,
    before.imageRequests,
  );

  const submission = { params, request_id, billing };
  const armed = await fetch(`${fixture}/fixture/hold-image`, {
    method: "POST",
  });
  assert.equal(armed.status, 200);
  const disconnect = new AbortController();
  const response = mcpRequest(
    first,
    {
      id: 9,
      method: "tools/call",
      params: { name: "create_image", arguments: submission },
    },
    {},
    disconnect.signal,
  )
    .then(result)
    .then(
      () => ({ responseArrived: true }),
      (error) => ({ error }),
    );
  let accepted;
  let retry;
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const state = await fixtureState(fixture);
      accepted = state.accepted[before.accepted.length];
      if (accepted) break;
      await pause(100);
    }
    assert(accepted, "API did not receive the initial image submission");
    assert.equal(accepted.key, `mcp:${request_id}`);
    assert.equal(accepted.material, "mlib_pilot");
    disconnect.abort();
    assert.equal((await response).error?.name, "AbortError");
    retry = await call(second, 10, "create_image", submission);
    assert(retry.content[0].text.includes(accepted.id));
    const after = await fixtureState(fixture);
    assert.equal(after.imageRequests, before.imageRequests + 2);
    assert.equal(after.accepted.length, before.accepted.length + 1);
    assert.equal(after.imageCharges, before.imageCharges + 1);
    assert.equal(after.uploaded, before.uploaded);
    assert.equal(after.completed, before.completed);
  } finally {
    disconnect.abort();
    await fetch(`${fixture}/fixture/release-image`, { method: "POST" });
  }

  const conflict = await toolReply(second, 11, "create_image", {
    ...submission,
    params: { ...params, prompt: "changed prompt under the same request ID" },
  });
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /different input/i);
  assert.equal(
    (await fixtureState(fixture)).imageCharges,
    before.imageCharges + 1,
  );
  const fresh = await call(second, 12, "create_image", {
    ...submission,
    request_id: randomUUID(),
  });
  const final = await fixtureState(fixture);
  const next = final.accepted[before.accepted.length + 1];
  assert(next);
  assert.notEqual(next.id, accepted.id);
  assert(fresh.content[0].text.includes(next.id));
  assert.equal(final.imageCharges, before.imageCharges + 2);
  return {
    clientDisconnectedAfterAcceptance: true,
    originalAndRetryTaskId: accepted.id,
    chargesForOriginalAndRetry: 1,
    additionalUploadOnRetry: 0,
    rejectedChangedInput: true,
    deliberateNewTaskId: next.id,
  };
}
