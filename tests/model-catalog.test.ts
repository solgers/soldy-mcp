import assert from "node:assert/strict";
import { test } from "node:test";
import { SoldyAPIClient } from "../server/api/client.js";

test("only full API-key requests select the MCP model catalog", async (t) => {
  const origin = "https://api.soldy.test";
  const requests: Request[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      requests.push(new Request(input, init));
      return Response.json({ code: 0, data: [] });
    },
  );
  const getKey = async () => "fixture";
  const stdio = new SoldyAPIClient(origin, getKey);
  for (const media of ["image", "video"]) {
    await stdio.get(`/public/${media}/models`);
    await stdio.post(`/public/${media}/estimate`, {});
    await stdio.post(`/public/project/${media}/generate`, {});
    await stdio.post(`/public/project/${media}/retry`, {});
  }
  await stdio.get("/public/project/quick-offer");
  await stdio.post("/public/project/video/finalize-draft", {});
  assert.equal(requests.length, 10);
  for (const request of requests) {
    assert.equal(new URL(request.url).origin, origin);
    assert.equal(request.headers.get("X-API-Key"), "fixture");
    assert.equal(request.headers.get("X-Soldy-Model-Surface"), "mcp");
  }

  for (const path of [
    "/public/marketing/models",
    "/public/audio/catalog",
    "/public/credits/wallet",
    "/public/project/image/tasks",
  ]) {
    await stdio.get(path);
    assert.equal(requests.at(-1)?.headers.has("X-Soldy-Model-Surface"), false);
  }

  for (const auth of [{ bearer: true }, { readOnly: true }]) {
    const client = new SoldyAPIClient(origin, getKey, undefined, auth);
    await client.get("/public/video/models");
    const headers = requests.at(-1)?.headers;
    assert.equal(headers?.has("X-Soldy-Model-Surface"), false);
    assert.equal(headers?.has("Authorization"), !!auth.bearer);
  }
});
