import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

export const subjectToken = "pilot-customer";
export const apiSecret = "pilot-fixture-only-secret-for-test";

const workspace = "ws_pilot";
const exchangePath = "/api/v1/mcp-oauth/exchange";
const expectedBasic = `Basic ${Buffer.from(`soldy-mcp:${apiSecret}`).toString("base64")}`;

export function createFixture() {
  const state = {
    exchanges: 0,
    uploaded: 0,
    completed: 0,
    accepted: [],
    imageRequests: 0,
    imageCharges: 0,
    waiting: 0,
  };
  const uploads = new Map();
  const generationKeys = new Map();
  const held = new Map();
  let released = false;
  let holdNextImage = false;
  let releaseImage;

  const server = createServer((req, res) => {
    async function readBody() {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      return Buffer.concat(chunks);
    }
    function respond(status, data) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    }
    function success(data) {
      respond(200, { code: 0, data });
    }

    async function route() {
      const path = new URL(req.url, "http://fixture").pathname;
      if (path === "/fixture/state") return respond(200, state);
      if (path === "/fixture/hold-image" && req.method === "POST") {
        holdNextImage = true;
        return respond(200, { armed: true });
      }
      if (path === "/fixture/release-image" && req.method === "POST") {
        holdNextImage = false;
        releaseImage?.();
        return respond(200, { released: true });
      }
      if (path === "/fixture/release" && req.method === "POST") {
        released = true;
        for (const resolve of held.values()) resolve();
        return respond(200, { released: true });
      }
      if (path === "/fixture/finish" && req.method === "POST") {
        respond(200, state);
        server.close();
        return;
      }
      if (path === exchangePath) {
        assert.equal(req.headers.authorization, expectedBasic);
        const token = new URLSearchParams((await readBody()).toString()).get(
          "subject_token",
        );
        if (token !== subjectToken)
          return respond(401, { error: "invalid_token" });
        state.exchanges += 1;
        return respond(200, {
          access_token: "sdyw.pilot-access",
          identity: {
            sub: "user_pilot",
            org_id: "org_pilot",
            client_id: "client_pilot",
            sid: "grant_pilot",
            exp: 9999999999,
            workspace,
            workspaceName: "Pilot only",
          },
        });
      }
      if (req.method === "PUT" && path.startsWith("/fixture/upload/")) {
        const upload = uploads.get(path.split("/").pop());
        assert(upload);
        const bytes = await readBody();
        assert.equal(bytes.length, upload.size);
        assert.equal(req.headers["x-goog-if-generation-match"], "0");
        upload.stored = true;
        state.uploaded += 1;
        res.writeHead(200).end();
        return;
      }
      assert.equal(req.headers.authorization, "Bearer sdyw.pilot-access");
      switch (path) {
        case "/api/v1/public/material-library/upload-ticket": {
          const payload = JSON.parse((await readBody()).toString());
          assert.equal(payload.workspace_id, workspace);
          const id = randomUUID();
          uploads.set(id, { name: payload.file_name, size: payload.file_size });
          return success({
            upload_id: id,
            upload_url: `https://storage.googleapis.com/mcp-pilot-fixture/${id}`,
            headers: {
              "Content-Type": "application/octet-stream",
              "x-goog-if-generation-match": "0",
            },
            expires_at: "2035-01-01T00:00:00Z",
          });
        }
        case "/api/v1/public/material-library/upload-complete": {
          const payload = JSON.parse((await readBody()).toString());
          assert.equal(payload.workspace_id, workspace);
          const upload = uploads.get(payload.upload_id);
          assert(upload?.stored);
          state.completed += 1;
          return success({
            id: "mlib_pilot",
            gcs_url: ["https://example.test/pilot.png"],
            material_type: "image",
            description_info: { name: upload.name },
          });
        }
        case "/api/v1/public/image/models":
          return success([
            {
              id: "gpt-image-2",
              provider: "pilot",
              modes: ["text_to_image", "image_to_image"],
              params: [
                { key: "num_images", type: "int", min: 1, max: 4, default: 4 },
                {
                  key: "image_urls",
                  type: "file",
                  max_count: 4,
                  modes: ["image_to_image"],
                },
              ],
            },
          ]);
        case "/api/v1/public/project/image/generate": {
          const payload = JSON.parse((await readBody()).toString());
          assert.equal(payload.num_images, 1);
          assert.equal(payload.workspace_id, workspace);
          state.imageRequests += 1;
          const { idempotency_key: key, ...input } = payload;
          const snapshot = JSON.stringify(input);
          const existing = generationKeys.get(key);
          if (existing) {
            if (existing.snapshot !== snapshot)
              return respond(200, {
                code: 400,
                msg: "Key was already used with different input",
              });
            return success({ id: existing.id, status: "processing" });
          }
          const id = `image_pilot_${state.accepted.length + 1}`;
          state.accepted.push({
            id,
            key,
            material:
              input.quick_generation_context?.selected_assets[0]?.source_id,
          });
          state.imageCharges += 1;
          if (key) generationKeys.set(key, { id, snapshot });
          if (holdNextImage) {
            holdNextImage = false;
            await new Promise((resolve) => {
              releaseImage = resolve;
            });
            releaseImage = undefined;
          }
          return success({ id, status: "processing" });
        }
        case "/api/v1/public/recast/tasks/task_pilot_held":
        case "/api/v1/public/recast/tasks/task_pilot":
          if (path.endsWith("_held") && !released) {
            state.waiting += 1;
            try {
              await new Promise((resolve) => held.set(res, resolve));
            } finally {
              held.delete(res);
              state.waiting -= 1;
            }
          }
          return success({
            id: path.split("/").pop(),
            project_id: "project_pilot",
            status: "succeeded",
            current_stage: "done",
            charged_cost: 1,
            reserved_credit_cost: 1,
          });
        default:
          throw new Error(`Unexpected mock API route: ${req.method} ${path}`);
      }
    }
    void route().catch((error) => {
      console.error(error.message);
      respond(500, { error: error.message });
    });
  });
  return server;
}
