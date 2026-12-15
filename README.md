# Soldy CLI and MCP

Connect your AI assistant to [Soldy](https://soldy.ai/mcp) through the Model Context Protocol (MCP). Create product video ads in Marketing Studio, remake a reference clip in Recast Studio, or choose an opening in Hooks Studio. Quick generates images and videos directly.

[Connect to the remote MCP server](https://soldy.ai/mcp) or start a local stdio server with `npx -y @soldy_ai/cli mcp`.

## Soldy CLI

Install with Node.js 20 or later.

```sh
npm install -g @soldy_ai/cli
soldy auth login
soldy auth status
soldy models image
soldy models video
```

Use a model ID from the list. If you can access multiple workspaces, include
`--workspace ID` from the status output.

```sh
soldy image "A silver camera on blue velvet" --model MODEL_ID
soldy video "Slowly pan across a sunlit desk" --model MODEL_ID
```

These commands return a quote. Review the workspace, settings and cost before
repeating the same command with `--confirm N`, where N is the estimated credit
amount. Use 0 for a free generation. If the estimate changes, review a new quote.
The response includes a task ID. Run `soldy task image TASK_ID` or
`soldy task video TASK_ID` to check progress. For an interrupted image submission,
reuse the printed `--request-id` with the same inputs. Check your project history
before repeating a video submission.

Browser login shares the local Soldy credential with the stdio server.
`soldy auth logout` removes the saved key for this API on this device.
It does not revoke keys or clear the optional SOLDY_API_KEY environment variable.
Keep credentials out of prompts.

Use `soldy mcp` as a local stdio server in a compatible assistant.
For Hermes, sign in first and run these commands in the same local profile.

```sh
hermes mcp add soldy --command soldy --args mcp
hermes skills install solgers/soldy-mcp/skills/soldy
```

Review the requested tools and skill before enabling them. After connecting,
ask Hermes to create an image or video with Soldy.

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
| `server/tools/{quick,quick-models,quick-filter,workspace}.ts` | Direct image/video generation and workspace selection |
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
For Marketing ads, `create_product` can identify a product from its uploaded images and returns a library reference. Repeating the same set of image contents in a workspace reuses the saved product and its original view order. Recast can select the saved images under Elements → Products.

The app-only `upload_studio_material` action transports files selected inside a card.
For direct uploads, call `upload_ticket` with `{"file_name":"clip.mp4","file_size":880636}` using the actual basename and byte count. Send a single raw PUT to `parts[0].url` with all returned headers and the exact Content-Length. Never forward OAuth credentials or log the signed URL. The URL expires after 15 minutes. Call `upload_complete` with `{"upload_id":"<returned UUID>"}` within one hour in the same workspace. Completion verifies the bytes and returns a material receipt; retry completion with the same ID after an interrupted response. Configure lifecycle expiry for abandoned objects under `material-upload-staging/` in the WIP bucket (at least one day).

`upload_material` accepts host attachments, HTTPS URLs and local stdio paths; it does not accept Base64.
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
| Staging, once deployed | `https://mcp-staging.soldy.ai/mcp` | `https://api-staging.soldy.ai` |
| Production, once deployed | `https://mcp.soldy.ai/mcp` | `https://api.soldy.ai` |

New connections should use `/mcp`. Existing clients using `/api/v1/mcp`
can keep their saved URL. Both paths use the same workspace authorization.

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
model discovery, workspace task reads, quotes and Quick Generation v2 creation. Use
public HTTP(S) URLs in the existing `input_assets` slots. Use `get_quick_quote` with the chosen model, mode, parameters and reference slots to check the current estimate and any free duration limit. Pass the approved billing choice to creation. Reuse existing products, avatars, setups and outputs with `source_type`, `source_id` and `url` in each input slot. A saved upload can be reused with
`{ "url": "...", "material_id": "mlib_..." }`. A failed upload stops
submission. Files already saved remain in the workspace. The local API-key
transport keeps its existing input behavior. Generation uses the organization's credits.

Call `get_workspaces` with `include_balance: true` to return both `workspaces`
and the organization's `available_credits`. By default the tool returns the
workspace list without requesting a balance. If credits are insufficient,
Marketing and Recast report the shortfall without a purchase link.

ChatGPT web needs a publicly reachable HTTPS MCP URL. Route the MCP resource
and its protected-resource metadata to MCP. The resource metadata points
clients to the API's public `/.well-known/oauth-authorization-server` document.
Route that document and `/api/v1/mcp-oauth/*` to Go API. The user's browser
opens the Soldy web consent page and returns to the registered client callback.
Loopback URLs are for desktop clients on the same machine.

Call `open_recast_showcases` to browse published Studio templates from the configured API, three per page. Selecting a template opens its editable draft in the same card with the published template ID, original video, example images and output settings. The picker plays visible video previews muted. Switch between Explore and Trending or scroll for more templates in the same card. Saving shares the draft with hosts that support context updates or widget state. Otherwise it stays in the current card. View more opens Recast Studio in the configured web environment.



### Claude web

The **Add to Claude** button on the [Soldy website](https://soldy.ai/mcp)
adds the full custom connector. It supports creation after authorization.

The separate [read-only connector](config-examples/claude-directory.md) is
being prepared for directory review. It can browse media, templates and models
and check saved task status. It uses `/mcp/claude` on the same host and
deployment as `/mcp`. Each endpoint requires its own workspace grant.

### Optional creative workflow skill

After connecting the server, you can install the `soldy` skill for guidance on
using Soldy's creative tools. Run the installer and select `soldy`.

```bash
npx skills add solgers/soldy-mcp --skill soldy
```

### Codex and Cursor plugins (hosted OAuth)

Install Soldy from its Git marketplace in Codex:

```bash
codex plugin marketplace add https://github.com/solgers/soldy-mcp.git --ref main
codex plugin add soldy@soldy
```

Open a new task and sign in to Soldy when prompted. Check the organization
before authorizing. Ask Codex to list the available Soldy tools without
invoking them to verify the connection.

The [Codex catalog](.agents/plugins/marketplace.json) and
[Cursor catalog](.cursor-plugin/marketplace.json) point to the same
[Soldy plugin](plugins/soldy/README.md). Both manifests explicitly reference
`./mcp.json`. Enable only one Soldy connection per client to avoid duplicate
tools. Run `bun test tests/marketplace-plugins.test.ts` from this package to
check both catalogs, the production endpoint and the plugin file list.

### Gemini CLI (hosted OAuth)

After the extension archive is published, install it from the public release:

```sh
gemini extensions install https://github.com/solgers/soldy-mcp
```

For local testing from this package, run `gemini extensions install ./config-examples/gemini` instead. Check `/mcp` in Gemini CLI, authorize Soldy in your browser and ask to list workspaces without starting a generation.

To publish, run `bun test tests/gemini-extension.test.ts`, then attach the following single archive to a GitHub release of `solgers/soldy-mcp`. Keep the `gemini-cli-extension` topic on the public repository. The archive root contains only the hosted manifest, so the separate admin skill stays out of the installation.

```sh
tar -czf soldy-gemini.tar.gz -C config-examples/gemini gemini-extension.json
```

### DeepSeek Harness

Use the [Soldy community bundle](config-examples/deepseek/README.md) with the Desktop or Web profile. The bundle runs a pinned Soldy CLI via `npx`. Start by listing `mcp__soldy__` tools without calling them.

### OpenClaw (ClawHub bundle)

See the [OpenClaw connection guide](config-examples/clawhub/README.md) for OAuth setup and a read-only check. To build a bundle locally with Node.js and `zip`, run this from the package directory and choose an unused output path.

```sh
node scripts/package-clawhub.mjs /tmp/soldy-clawhub.zip
unzip -l /tmp/soldy-clawhub.zip
```

The archive includes the public Soldy skill, its five references, the icon, the connection guide and four manifests. Upload it separately as a ClawHub Bundle Plugin. Building the archive does not publish anything.

### Claude Desktop, Cursor and Gemini CLI (stdio)

Add this entry to `claude_desktop_config.json`, `.cursor/mcp.json` or
`~/.gemini/settings.json`, respectively.

```json
{
  "mcpServers": {
    "soldy": {
      "command": "npx",
      "args": ["-y", "@soldy_ai/cli", "mcp"]
    }
  }
}
```

### Claude Code or Codex (stdio)

```bash
claude mcp add soldy -- npx -y @soldy_ai/cli mcp
```

For Codex, use `codex mcp add soldy -- npx -y @soldy_ai/cli mcp`.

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

Call `get_quick_models` with `media_type` alone to browse the current account's
catalog. Add an exact `model` ID for details. To check a proposed setup, send
the known constraints together in one read-only call.

```json
{
  "media_type": "video",
  "mode": "references",
  "duration": 30,
  "ratio": "9:16",
  "inputs": { "image": 3, "video": 1 }
}
```

For video, pass `resolution` as a pixel height or a model label. Filtering and
submission use the selected mode and reference profile to resolve the exact
catalog value. Unsupported resolutions are rejected before generation.

Each call reads the same published registry as Quick. A matching model must
support the requested controls in a single mode and input profile. Supply
additional scalar controls in `parameters`. Pass `inputs: {}` for text alone,
or omit `inputs` if the reference counts are unknown. The result lists matching
`models` and, for filtered searches, `exclusions` with reasons. The read-only
Claude directory keeps its `items` response and exposes a subset of controls.

Use the returned settings and actual reference files for an approved
submission. Discovery checks catalog constraints only. It does not inspect
files, check account benefits, quote credits or reserve a generation.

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
| `soldy recast-mcp`          | `SOLDY_API_URL` and a user-scoped `SOLDY_API_KEY`. Set `SOLDY_WEB_URL` to the web origin for result links. | List and read published templates, create a task using a workspace product or avatar, read status, cost and result links.                             |
| `soldy recast-internal-mcp` | `SOLDY_ADMIN_API_URL` and a personal `SOLDY_API_KEY` (legacy admin session tokens are also supported).     | Sync and inspect feeds, submit share links, read candidates, list available workspaces, start an evaluation, read its report and retry a failed slot. |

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

## Tool naming migration

Tools use `verb_object` names. Use plural objects for list/search, singular objects for exact reads. Upload/import tools return material references; create/update/delete tools change library objects. Opening a Studio or requesting a quote never submits a generation.

Refresh the client tool catalog after upgrading. The following old names are replaced rather than advertised as duplicate tools:

| Previous name | Current name |
| --- | --- |
| avatar_search | get_avatars (including exact avatar_id lookup) |
| avatar_upload | create_avatar (uploads and creates a persistent Avatar) |
| product_upload_images / upload_product_images | upload_material once per image; preserve the returned reference order |
| product_parse_url | parse_product_url |
| product_create | create_product |
| product_update | update_product |
| product_delete | delete_product |
| image_generate | create_image |
| video_generate | create_video |

`upload_material` accepts image, video or audio from a host-provided downloadable attachment or public HTTPS URL, and local paths only on local stdio. Read `references/material.md` for source selection and Studio handoff. It returns a material ID and URL without creating an Avatar or product object. Multiple photos of one product occupy one product slot using `url` and `additional_urls`.

Workspace-bound OAuth exposes `create_avatar` (one portrait attachment or HTTPS image in the granted workspace), `get_avatars`, `parse_product_url` and `delete_quick_task` with server-enforced workspace restrictions. Local-file library creation, organization-wide private Hooks, unscoped Marketing history, workspace switching and destructive library operations remain unavailable to that grant. Enabling those requires an explicit permission and resource-scope contract, not removal of the authorization boundary. Quick deletion, retry and draft finalization check the actual task and parent project against the approved workspace, then use the website handlers. Running tasks and unsettled image charges remain protected. API and MCP deployments must both be updated for these remote routes.

Query tools use `get_*`; creation tools use `create_*`. Collections use plural nouns and individual quotes use singular `quote`. `get_avatars` always returns `items`, including an exact `avatar_id` lookup. UI opening tools retain `open_*` / `show_*`.

Additional tool migrations (refresh the connection after upgrade):

| Previous name | Current name |
| --- | --- |
| search_avatars | get_avatars |
| list_workspaces | get_workspaces |
| list_quick_models | get_quick_models |
| list_quick_tasks | get_quick_tasks |
| get_quick_task_lineage | get_quick_tasks with task_id and include_attempts=true |
| list_studio_materials | get_studio_materials |
| list_marketing_templates | get_marketing_templates |
| list_hook_presets | get_hook_presets |
| list_marketing_generations | get_marketing_generations |
| quote_marketing_generation | get_marketing_quote |
| quote_recast_generation | get_recast_quote |
| generate_marketing_video | create_marketing_video |
| generate_recast_video | create_recast_video |
| generate_image | create_image |
| generate_video | create_video |
| read_recast_showcase_page | get_recast_showcase_page |
| get_avatar | get_avatars with avatar_id |

Upload and card naming migration:

| Previous name | Current name |
| --- | --- |
| import_studio_image / upload_studio_image | upload_material |
| import_recast_video | upload_recast_video |
| show_marketing_presets | open_marketing_presets |
| show_hook_presets | open_hook_presets |
| show_recast_showcases | open_recast_showcases |
