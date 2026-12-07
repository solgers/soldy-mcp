# @soldy_ai/mcp

A Model Context Protocol (MCP) server for [Soldy AI](https://soldy.ai) — generate video ads and images directly from any MCP client.

## Repository layout

| Directory | Contents |
| --- | --- |
| `server/{index,http,server}.ts` | stdio entry, HTTP entry and shared MCP composition root |
| `server/auth/` | Local API-key login and token exchange with the Soldy OAuth API |
| `src/recast-*.ts` | Existing Recast product and admin CLI entry points and their helpers |
| `server/transport/` | HTTP protocol, discovery, authenticated sessions and lifecycle |
| `server/api/` | Soldy REST client, upload/path helpers and API errors |
| `server/tools/marketing/` | Marketing and Hooks catalog tools, creation card and generation |
| `server/tools/recast/` | Published catalog, showcase card, reference-video import, quoting and generation |
| `server/tools/assets/` | Product/avatar libraries and shared Studio material upload/picker tools |
| `server/tools/{quick,workspace}.ts` | Direct image/video generation and workspace selection |
| `server/ui/` | Shared HTML loading, result-card registration and web links |
| `server/instructions.ts` | Server routing and execution boundaries |
| `web/src/{marketing,recast}/` | Studio-specific browser markup, scripts and previews |
| `web/src/{shared,results,auth}/` | Shared Studio controls/material dialog, result view and login callback pages |
| `skills/` | Studio workflows and Recast admin instructions |
| `scripts/` | Build, resource compatibility and actual tool catalog export |
| `tests/` | Standalone MCP smoke tests and package/resource verification |

Run `bun run build` to clear obsolete build output and compile the server into `dist/`. The public entry points remain `dist/index.js` and `dist/http.js`. Published showcases come from the API. The published package includes the HTML views alongside the compiled server. The widgets use inline CSS and JavaScript and need no separate browser build step. The organization and workspace consent form runs on the Soldy website.

Add tools to their owning domain and wire registration in `server/server.ts`.
Domain tools use `server/api` for REST and `server/ui` for shared presentation;
they do not depend on the HTTP transport. Marketing and Recast share the
material picker, controls and quote/submission UI in `web/src/shared`.
Keep module names aligned across server and browser code (`studio`, `gallery`).
Hooks currently belongs to the Marketing workflow; it does not need a duplicate
Studio implementation. A small capability stays
a file until there are multiple cohesive parts to group.

Edit the Studio workflow sources in `services/mcp/skills/soldy/`. Both HTTP and stdio clients can read these same files through the read-only `load_skill` tool. Call it without arguments for the entry guide, or pass a skill-relative file such as `references/recast.md`. A separate plugin installation is optional for this workflow.

Cards and Agent workflows share Marketing/Recast quote, generate and result tools.
The only app-only action is `upload_studio_material`, which transports image bytes.
Run `bun run scripts/tool-catalog.ts` from this directory to generate a local
`docs/tools.md` from the registered tools, including authentication and widget
visibility. Add `--absolute-links` for source navigation in Codex. Reconnect
existing MCP clients after changing tool registrations.

## Local card development

For a local checkout, configure the existing Codex MCP server to launch Bun with
the absolute path to `services/mcp/server/index.ts` and set
`SOLDY_MCP_LIVE_UI = "1"` in that server's environment. Reconnect once after
switching entry points. Keep your existing API and workspace settings.

With this flag, each MCP `resources/read` for a Marketing, Hooks, Recast or result
card renders the current files in `web/src/`. Edit the template, CSS or browser
JavaScript, then open a new card in the conversation. A mounted card keeps its
current document and edits. A host that caches resources must request the URI
again to pick up the changes. TypeScript tool or registration changes take
effect on a fresh MCP process. Published installations default to a snapshot.

## Installation

### OAuth HTTP for Codex, Claude Code and ChatGPT web

Soldy hosts the workspace chooser and Allow/Deny screen. WorkOS AuthKit handles
Soldy login. A connection grants one client access to one workspace. Start
the connection in the MCP client so the login page can resume the request.

| Environment | MCP entry | OAuth issuer / API base |
| --- | --- | --- |
| Local slot 0 | `http://localhost:8083/mcp` | `http://localhost:8080` |
| Staging, once deployed | `https://mcp-staging.soldy.ai/api/v1/mcp` | `https://api-staging.soldy.ai` |
| Production, once deployed | `https://mcp.soldy.ai/api/v1/mcp` | `https://api.soldy.ai` |

Use Node 22 LTS or newer. Build with `bun run build` and start with
`bun run start:http`. For development, `bun run dev:http` loads the MCP
service's `.env.local`. Use [the local environment example](config-examples/http.env.example)
with the ports for your development slot.

| Service | Required configuration |
| --- | --- |
| MCP | `SOLDY_MCP_URL`, `SOLDY_API_URL`, `SOLDY_WEB_URL`, `SOLDY_MCP_API_SECRET` |
| Web | Existing AuthKit configuration and `NEXT_PUBLIC_CORE_API_URL` |
| API | `SOLDY_MCP_ISSUER`, `SOLDY_MCP_URL`, `SOLDY_MCP_WEB_URL`, the same `SOLDY_MCP_API_SECRET`, and the existing Redis connection |

Generate a random secret of at least 32 bytes for each environment. Store it
on the API and MCP servers. The API checks it on the service-to-service token
exchange, then issues a distinct short-lived bearer for the API. OAuth state,
workspace grants and opaque tokens live in the API's existing Redis. The API
validates that credential against the grant and current organization. Remote MCP
fills workspace parameters from the grant and checks the workspace before
returning references or polling Quick tasks. The API authorizes ID-only Recast
template and task reads before returning private data or polling a provider.

Connect locally with `codex mcp add soldy-local --url http://localhost:8083/mcp`.
Run `codex mcp login soldy-local` to authorize that entry.
In Claude Code, run `claude mcp add --transport http soldy <MCP_URL>` with the
URL for your environment, then open `/mcp` to authorize. Complete Soldy login,
choose an organization/workspace, then allow the connection. Deny returns
`access_denied` to the same client. Reauthorize to change workspaces.
The scoped connection exposes template browsing, Recast examples, image/video
model discovery, workspace task reads and Quick Generation v2 creation. Use
public HTTP(S) URLs in the existing `input_assets` slots. For remote Quick
generation, Soldy uploads each reference and saves it in the authorized
workspace before submitting the task. A saved upload can be reused with
`{ "url": "...", "material_id": "mlib_..." }`. A failed upload stops
submission. Files already saved remain in the workspace. The local API-key
transport keeps its existing input behavior. Generation uses the organization's credits.

ChatGPT web needs a publicly reachable HTTPS MCP URL. Route the MCP resource
and its protected-resource metadata to MCP. The resource metadata points
clients to the API's public `/.well-known/oauth-authorization-server` document.
Route that document and `/api/v1/mcp-oauth/*` to Go API. The user's browser
opens the Soldy web consent page and returns to the registered client callback.
Loopback URLs are for desktop clients on the same machine.

Call `show_recast_showcases` to browse published Studio templates from the configured API, three per page. Selecting a template opens its editable draft in the same card with the published template ID, original video, example images and output settings. The picker plays visible video previews muted. Switch between Explore and Trending or scroll for more templates in the same card. Saving shares the draft with hosts that support context updates or widget state. Otherwise it stays in the current card. View more opens Recast Studio in the configured web environment.



### Optional creative workflow skill

After connecting the server, you can install the `soldy` skill for guidance on
using Soldy's creative tools. Run the installer and select `soldy`.

```bash
npx skills add https://github.com/solgers/soldy-mcp
```

### Claude Desktop, Cursor and Gemini CLI (stdio)

Add this entry to `claude_desktop_config.json`, `.cursor/mcp.json` or
`~/.gemini/settings.json`, respectively.

```json
{
  "mcpServers": {
    "soldy": {
      "command": "npx",
      "args": ["-y", "@soldy_ai/mcp"]
    }
  }
}
```

### Claude Code or Codex (stdio)

```bash
claude mcp add soldy -- npx -y @soldy_ai/mcp
```

For Codex, use `codex mcp add soldy -- npx -y @soldy_ai/mcp`.

## Legacy stdio authentication

No configuration needed: on first use the server opens your browser to log in
to Soldy. Once you're signed in, an API key is created automatically and cached
at `~/.soldy/credentials.json` — later sessions reuse it without opening the
browser again.

To skip the browser flow (CI, headless machines), set the `SOLDY_API_KEY`
environment variable instead; it always takes precedence. Get an API key at
[app.soldy.ai/app/settings](https://app.soldy.ai/app/settings).

## What You Can Do

Two one-shot generation paths — no projects, no conversational agent.

**Quick Create** (provider-agnostic direct render)

- Generate video tasks with Seedance 2.0 / Seedance 2.0 Fast / Seedance 2.0 Mini / Kling 2.6 / MiniMax H3
- Generate image tasks with GPT Image 2 / Nano Banana Pro / Nano Banana 2 (Gemini)
- Submit prompts + reference media, then poll, list, retry, or delete tasks

**Marketing Studio** (template-driven Video Ads)

- Browse the live published template catalog — 21 formats across UGC (UGC Try
  On, Unboxing ASMR, Direct to Camera, Routine Insert, Try It On Face, Sneakers
  Try-On, Testimonial, This Saved Me, Before & After, Show How It Works, Giant
  Figure, …) and commercial (TV Spot, Hyper Motion, Wild Concept, Product In
  Use, Close-Up-Detail Proof, Show the Texture, Model Pro Try-On) — plus a
  `Direct` no-template fallback
- Render an ad from a single call, with the template's own duration limits
- Attach an optional opening hook from the Hooks Studio library
- Attach role-tagged product/avatar reference images across aspect ratios
  (9:16, 16:9, 1:1, …)
- Share generated Video Ads via public read-only links and browse render history

## Standalone Recast commands

### Recast Studio

Run `bun run build` in this directory. The package provides two independent
stdio entry points. Configure only the credentials for the entry point in use.

| Command                     | Connection                                                                                                 | Tools                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `soldy-recast-mcp`          | `SOLDY_API_URL` and a user-scoped `SOLDY_API_KEY`. Set `SOLDY_WEB_URL` to the web origin for result links. | List and read published templates, create a task using a workspace product or avatar, read status, cost and result links.                             |
| `soldy-recast-internal-mcp` | `SOLDY_ADMIN_API_URL` and a personal `SOLDY_API_KEY` (legacy admin session tokens are also supported).     | Sync and inspect feeds, submit share links, read candidates, list available workspaces, start an evaluation, read its report and retry a failed slot. |

For a local checkout, start `node dist/recast-product.js` or
`node dist/recast-internal.js`. Set the product API origin to
`http://127.0.0.1:8080`, the admin origin to `http://127.0.0.1:8081`, and the
web origin to `http://localhost:3000`. Reuse the same request key when retrying
the same submission. A new generation incurs the normal workspace charge.

Administrators can open **Recast → Connect MCP**, choose their billing organization and generate a personal connection configuration. Paste it into the MCP client. It installs the internal binary and supplies the admin API origin and `SOLDY_API_KEY`. Regenerating or revoking invalidates the previous key everywhere it was used. The environment gate controls internal tool access. A personal key must belong to an active Soldy user with a matching active admin account and current organization membership. Generation uses the selected organization's credits.

In **Agent Install**, choose Codex or Claude Code and run the displayed connector command in a terminal. The npm package includes the Recast Admin workflow skill. The connector registers the server and installs the bundled skill in the chosen client's skills directory. Reopen the client to load both. **Manual Config** registers the MCP server only.

For a reviewed Higgsfield batch, supply the target workspace, total credit ceiling and a stable request UUID when starting the scan. The backend starts an evaluation (optional `evaluation.task_count`, 1–5, default 1) for candidates approved during that run, including while the client is closed. Use the run ID to resume, check imports and read evaluation reports. Publishing requires an authorized publisher and an explicitly selected result. A scan without an evaluation budget remains scan-only. For manual evaluations, pass the same optional `task_count` to `quote_evaluation` and `start_evaluation`. In a Feishu bot mention, add a space followed by `task_count=2` after the video link to request two tests per link.

To make one edited variant, call `get_report` for the finished batch. Pass its
candidate ID and the selected successful task ID to `get_evaluation_edit_draft`.
The draft includes the original recipe, the image limit and the credit estimate
for one video. Browse approved replacements with `list_test_asset_categories`
and `list_test_assets`.

Call `start_edited_evaluation` with the complete ordered image list. For example,
`[{ "original_index": 1 }, { "catalog_id": 42, "replaces_original_index": 0 }]`
keeps the second original image first and replaces the first original image
with asset 42. Original indexes are zero-based. Omit `prompt` to update existing
numbered references from the new order. Supply an adjusted prompt if you remove
a referenced image or want to mention a newly added image. Use an approved
`max_credits` and a stable UUID v4. The tool returns a new evaluation ID to follow
with `get_report`. Both finished videos remain available under the candidate.

## License

Proprietary
