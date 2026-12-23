# Soldy CLI and MCP

Connect your AI assistant to [Soldy](https://soldy.ai/mcp) through the Model Context Protocol (MCP). Create product ads, openings and reference-based videos with general media tools and the user's applicable skill. Use Marketing, Hooks or Recast Studio only when explicitly requested. Use the [media generation guide](skills/soldy/references/media.md) for images, videos, speech, voice changes and authorized voice cloning.

[Connect to the remote MCP server](https://soldy.ai/mcp) or start a local stdio server with `npx -y @soldy_ai/cli mcp`.

## Workflow commands

Routine generation, queries and task follow-ups use tools directly. A slash command or a request to use a named Studio loads the selected command directly. For example, send `/marketing-studio Make a UGC try-on ad for the navy hoodie I just selected`. The assistant matches a published example. Ask to browse if you prefer to choose one yourself. Generation needs a quote and confirmation.

| Command | Purpose |
| --- | --- |
| `/marketing-studio` | Use a Marketing Studio template |
| `/hooks-studio` | Use the Hooks Studio workflow |
| `/recast-studio` | Remake an authorized reference clip in Recast Studio |

These are chat commands. The assistant keeps the user's brief in context and sends only the selected command token to the existing read-only tool, for example `load_skill({"command":"/marketing-studio"})`. Soldy resolves the token from the tool arguments. It does not publish MCP prompts or require a client slash menu.

`load_skill({"file":"references/marketing.md"})` reads the same guide as `/marketing-studio`. Choose one selector at a time. Commands are case-insensitive and must match a whole token. Unknown commands and conflicting selectors return a tool error. The read-only directory has no `load_skill` tool.

The short names `/marketing`, `/hooks` and `/recast` resolve only to published skills. They never fall back to a Studio. Refresh existing MCP connections when upgrading to the new Studio names.

Admin operators manage public commands under **Template Library → MCP Skills**. Type instructions or upload UTF-8 `.txt`, `.md` or `.markdown` files up to 128 KiB. When `SKILL.md` starts with YAML front matter, its `name` supplies the command and its `description` supplies the matching text (up to 1,024 characters). The editor keeps the body below the header. Describe the intended outcome and when to use the skill. Save a draft before publishing.

For a new specialized or multi-step creative goal without a chosen workflow, `load_skill({})` and `load_skill({"file":"SKILL.md"})` include the live published commands and descriptions. The host model selects a clear match by meaning, then loads just that command's instructions. Explicit choices take precedence. A missing catalog leaves the bundled guide available. Studio selection and spending still require explicit user intent.

Only published instructions are returned for the command. Saving another draft leaves that version live. Unpublishing removes it from new reads and keeps the draft. Do not put secrets in published guides. Existing clients must refresh the tool schema once when upgrading from the fixed command list. Subsequent publications require no reconnect.

Ordinary image, video, audio, product-ad and reference-based requests use general media capabilities. A leading Studio command or an explicit request to use Marketing Studio, Hooks Studio or Recast Studio anywhere in the brief selects the matching workflow. Asking to start from a named Studio’s published examples counts. Questions, negations and names inside supplied files do not. Honor requests for review before transferring assets or the brief. These commands do not change which tools the connection exposes.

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
| `server/tools/marketing/` | Ad templates, Hooks, quotes and generation |
| `server/tools/recast/` | Published catalog, showcase card, reference-video import, quoting and generation |
| `server/tools/audio/` | Speech models, voice previews, recording uploads, quotes, creation and task history |
| `server/tools/media-*.ts` | Shared discovery, quoting, batch generation and task status |
| `server/tools/assets/` | Product/avatar libraries and shared Studio material upload/picker tools |
| `server/tools/{quick,quick-models,quick-filter,workspace}.ts` | Direct image/video generation and workspace selection |
| `server/ui/` | Shared HTML loading, result-card registration and web links |
| `server/instructions.ts` | Server routing and execution boundaries |
| `web/src/recast/` | Recast showcase browser, studio and previews |
| `web/src/{shared,results,auth}/` | Shared Studio controls/material dialog, result view and login callback pages |
| `skills/` | Studio workflows and Recast admin instructions |
| `scripts/` | Build, resource compatibility and actual tool catalog export |
| `tests/` | Standalone MCP smoke tests and package/resource verification |

Run `bun run build` to clear obsolete build output and compile the server into `dist/`. The public entry points remain `dist/index.js` and `dist/http.js`. Published showcases come from the API. The published package includes the HTML views alongside the compiled server. The widgets use inline CSS and JavaScript and need no separate browser build step. The organization and workspace consent form runs on the Soldy website.

Add tools to their owning domain and wire registration in `server/server.ts`.
Domain tools use `server/api` for REST and `server/ui` for shared presentation.
They are independent of the HTTP transport.

Edit the Studio workflow sources in `services/mcp/skills/soldy/`. Both HTTP and stdio clients can read these same files through the read-only `load_skill` tool. Call it without arguments for the entry guide, pass a [workflow command](#workflow-commands), or supply a skill-relative file such as `references/recast.md`. A separate plugin installation is optional for this workflow.

Explicit Marketing and Recast Studio workflows support their existing editable cards and quote flows.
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

With this flag, each MCP `resources/read` for a Recast or result card renders
the current files in `web/src/`. Edit the template, CSS or browser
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

**Tool refresh on rolling updates.** In stateless HTTP mode, clients can open
an authenticated SSE GET and receive `notifications/tools/list_changed` when
their pod drains, even if the release has the same tool definitions. The client
can then fetch `tools/list` again. POST-only clients keep working. Codex gets a
signed session ID so it can open the stream across replicas. Each request still
requires its own OAuth authorization.

Claude Code 2.1.351 refreshed automatically in a local rollout. Codex
0.178.0-alpha.5 required `codex --enable mcp_tool_list_changed` for direct HTTP.
Check `codex features list` for availability. Other hosts may cache tools.
Reconnect once if upgrading from a server without notifications or if the
client missed the event. Restart a local stdio process to pick up a new
package. Publishing a skill does not trigger a deployment notification.

Use Node 22 LTS or newer. Build with `bun run build` and start with
`bun run start:http`.

For local development, run `make dev` and then `make mcp` from the repository
root. The stack sets the variables below for the API and MCP, generates their
shared secret and uses this checkout's ports. `make mcp` waits for both services
and prints the client commands. The server restarts when its source changes, and
connected clients keep their authorization. Use `make logs SERVICE=mcp` and
`make stop SERVICE=mcp` to manage it.

To run MCP without that stack, `bun run dev:http` loads the MCP service's
`.env.local`. Start from [the local environment example](config-examples/http.env.example).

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
The scoped connection exposes template browsing, Recast examples, model discovery,
workspace task reads, quotes, Quick Generation v2 and Audio Studio. For Quick, use
public HTTP(S) URLs in `params.medias` or model-specific `params.input_assets` slots. Use `get_quote` with the media type, chosen model, mode, parameters and reference slots to check the current estimate and any free duration limit. Pass the approved billing choice to creation. Reuse existing products, avatars, setups and outputs with `source_type`, `source_id` and `url` in each input slot. A saved upload can be reused with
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

Call `show_recast_showcases` to browse published Studio templates from the configured API, up to 12 per page. The picker requests the next page when one screen of templates remains. Selecting a template opens its editable draft in the same card with the published template ID, original video, example images and output settings. The picker plays visible video previews muted. Switch between Explore and Trending or scroll for more templates in the same card. Saving shares the draft with hosts that support context updates or widget state. Otherwise it stays in the current card. View more opens Recast Studio in the configured web environment.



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

The archive includes the public Soldy skill, its workflow references, the icon, the connection guide and four manifests. Upload it separately as a ClawHub Bundle Plugin. Building the archive does not publish anything.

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

**Shared queries for image, video and audio generation**

On the full MCP server, pass `media_type` as `image`, `video` or `audio` to
`get_models`, `get_quote` and `get_tasks`. For a known ID, `get_models` also accepts
`model_id` alone and returns matches in `models[]` for all three media types.
Use the requested output type even
when the references have another type. Marketing and Recast keep their own tools.

Every Soldy model has a `description` of its capabilities. Selected models also have
a `purpose` suggesting when to choose them. Check live constraints before using
any suggestion. Honor a compatible model named by the user, even if it has no
`purpose`.

| Goal | Arguments in addition to `media_type` |
| --- | --- |
| Discover models | Omit other fields to browse or pass an exact `model` to `get_models`. |
| Estimate one task | Pass image or video settings in `params` to `get_quote`. For audio, put the settings in `request`. |
| Compare estimates | Pass `requests` to `get_quote` with 1–6 independent configurations. Each entry is `{index, params}` for images or videos, or a raw audio request. Each covers one output. Quote voice clones individually. |
| Browse tasks | Call `get_tasks` with optional `page_size`. Quick supports `page` and `project_id`. Audio supports `cursor` and `kind`. |
| Read one task | Pass `job_id` to `get_tasks`. Quick also supports `include_attempts=true` for retry history. |
| Read several tasks | Pass 1–8 IDs in `job_ids` to `get_tasks`. Repeated IDs retain their positions. Omit filters and `job_id`. Each item contains its zero-based `index`, `job_id` and either `task` or `error`. |
| Wait for submitted tasks | Pass 1–8 distinct `jobs` to `jobs_wait`, each with its original `index` and `job_id`. Set `timeout_seconds` from 0 to 15 (default 15, 0 for a snapshot). |
| Preview one task | On request, call `show_quick_result` with the existing `job_id` for an image, video, speech or voice change task. |
| Preview a batch | Use `show_generation_by_ids` with 1–24 distinct `jobs` containing `index` and `job_id`. Images, videos and audio share a gallery sorted by index. Each task occupies one tile, including failures. The gallery shows 12 tasks per page and the first output per successful task. |

Clicking **Reference** can send `selected_result` to the host. Use its
`status_tool`, `job_id` and `media_type` to identify the task. Its zero-based
`preview_index` refers to the task’s preview list. Verify the original output
and workspace permissions before reuse. Selection never submits a task or
authorizes spending.

**Reference a saved image**

Use `show_materials` to choose workspace images from uploads, products, avatars
or generations. **Use in chat** keeps the workspace and `selected_materials`
in selection order, including across tabs. Hosts advertising the `openai/message`
draft extension receive a removable context and an editable prompt with
`send: false`. Other hosts can attach the selection as context for the next
turn or offer it for copying. The picker never sends a chat message automatically.
Without interactive cards, use `get_studio_materials` and let the user choose in chat.

For a named product in a new conversation, query the active workspace again.

```json
{ "source": "products", "search": "@White Tea", "include_references": true }
```

Use only a `unique` exact name in the requested source. Ask for a selection
when multiple matches or incomplete results prevent resolving the name.
Generated image search covers one fetched page. Names are scoped lookups,
so an old ordinal or a renamed item cannot establish a selection.

For local stdio, upload each new local reference once with `upload_material` using
`local_path` and `media_type`. Reuse its `reference` for both `get_quote` and
image or video creation. File paths in `params.input_assets` are rejected on
all connections, including single submissions.

For Quick, place the selected `token` in the prompt and pass its paired
`reference` in the file slot from `get_models`. Keep the original `url`,
source identity, selected product views and output index when present.
The picker key identifies the source across lookups. At Quick submission the
adapter resolves each token against the inputs, then numbers the references by
media type in input order, like the website. For example, the first product
gets `@material:[Image 1]` and keeps its saved product ID in `source_id`.
Additional views follow the primary images. The mask has no mention number.
Browsing and selecting spend no credits and grant no approval to generate.

**Submit a quoted image or video**

Pass the complete top-level `billing` from `get_quote` to `create_image` or
`create_video` even for one output. Single-output quotes include
`billing.approved_model`, the resolved model ID. If that ID changes, get a
new quote and approval. Keep the quoted workspace and payment choice.

**Generate multiple outputs with the same settings**

Use `params.count` for images and videos or top-level `count` for audio in both `get_quote` and the corresponding creation tool. It defaults to 1. Show the quoted total once
and get approval for that quantity. Requote if the quantity changes.

| Tool | Supported quantity | Result |
| --- | --- | --- |
| `create_image` | 1–4, subject to the model's `count` choices in `get_models`. Some models accept only 1 or 4. | One task with the requested number of images. |
| `create_video` | 1–6 | One task per video. |
| `create_audio` | 1–6 for speech or voice change. Quote and create one clone at a time. | One task per recording, subject to the shared running task limit. |

For example, use `count=3` with one audio `request` to get three takes of the
same line. For multiple images or videos, include the exact `prompt`, any
`project_id` and reference receipts in the quote. Supply `video_seconds` for
video inputs and put `generate_audio` and `negative_prompt` directly in `params`
when applicable. For multiple videos or recordings, submit the same settings
and `count` with the quote's top-level `billing` and `confirmed=true`. Read
the ordered submission receipts as described below.

**Quote and submit a batch with different settings**

Each batch contains 1–6 independent requests of one output type. Use one
entry per output. Omit `count` both inside and alongside `requests`. Repeated
entries create separate tasks and can each spend credits. Prepare saved
workspace receipts for Quick references and retain the identity fields on each
reference. Each image or video entry requires a unique nonnegative `index` and
a `params` object. Put all settings directly in `params`, including `model`,
`prompt`, `medias`, `aspect_ratio` and supported controls like `generate_audio`.
Use `input_assets` instead of `medias` for special slots such as masks.
Audio accepts raw `speech` and `voice_change` requests. Both kinds share a limit
on running tasks. The tool checks current usage before each group and waits
up to 20 seconds for available slots during batch submission. Admission
checks capacity again under a per-user lock.

Existing OAuth grants must reconnect for Audio Studio access. Other access
is unchanged. Upload a recording with `upload_audio` and pass the private
`recording` receipt unchanged in the same workspace. Source recordings
and voice training samples are excluded from task results.

Charges follow the website's settlement rules. The final charge can be higher
or lower than the estimate. A price change alone does not require another
quote or confirmation.

For example, replace `MODEL_ID` with a model that supports both durations and
call `get_quote` with the following video settings.

```json
{
  "media_type": "video",
  "requests": [
    { "index": 0, "params": { "model": "MODEL_ID", "mode": "text_to_video", "prompt": "A sailboat at dawn", "duration": 5 } },
    { "index": 1, "params": { "model": "MODEL_ID", "mode": "text_to_video", "prompt": "A sailboat at dusk", "duration": 10 } }
  ]
}
```

Show the workspace, each estimate, total `estimated_credits`, `available_credits`
and projected balance. A quote reserves neither credits nor free uses. Stop if
the quote fails or `can_afford` is false. Requote and confirm changes to the
workspace, settings, selection or billing choice. If a free offer expires,
stop and ask before spending credits.

After the user approves the entire batch, call `create_video_batch` with the
original `requests` array, the quote's top-level `billing` and `confirmed=true`.
Use `create_image_batch` or `create_audio_batch` for the other output types.
Batch calls need no `request_id`. Repeating the call can incur new charges.

Read `submitted_count`, `failed_count`, `unknown_count`, `not_submitted_count` and each item's
zero-based `index` and `status`. A `submitted` entry has its own `job_id`.
Another entry may report `submission_failed` or `unknown`. Keep the accepted
job IDs, check history for uncertain submissions and never replay the whole
batch automatically. A `not_submitted` item never reached generation. After
authorization loss, reconnect before requesting a new quote. Submit remaining
items only after approval.

**Wait for results**

Unless the user wants submission only, use the read-only `jobs_wait` tool
for accepted image, video, speech and voice change tasks. A group can mix types.
Single and batch generation receipts include `jobs` with only accepted entries.
Pass that array directly to `jobs_wait` when nonempty. Preserve each original `index` across
retries (0 for a single task). Offset indices when combining batches to keep
them unique. For example, to check two remaining jobs:

```json
{"jobs":[{"index":1,"job_id":"imgtask_a"},{"index":4,"job_id":"vidtask_b"}],"timeout_seconds":0}
```

Read `jobs` and `summary`. Until `all_terminal` is true, wait `poll_after_seconds`
and recheck active jobs, including `lookup_failed` only when `retryable` is true.
Report permanent lookup failures separately. A completed job may include its
first authorized `result_url`. Use `get_tasks` for all outputs. Stop on user
cancellation. Waiting opens no card and never repeats a submission.

- Single and `count` calls display an updating card immediately on supported
  hosts. Reuse it even when one call submits multiple recordings or videos.
- Independent batch calls return receipts without a card. Once all groups
  settle and at least one job is terminal, pass the original indexed jobs to
  `show_generation_by_ids` together, including failed and unresolved jobs.
  Offset indices by preceding group sizes before combining groups. The response
  contains `jobs` for every requested ID, `items` for found jobs and `all_found`.
  A failed generation counts as found. Batch prompts are redacted to empty strings.
  Split sets larger than 24 IDs. If every ID is unresolved,
  report that in text and skip the gallery. Use `get_tasks` for text-only results.

**Quick Create** (provider-agnostic direct render)

Call `get_models` with `media_type` alone to browse the current account's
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

Discovery starts with the Quick catalog and includes eligible MCP additions.
A matching model must support the requested controls in a single mode and
input profile. Supply additional scalar controls in `parameters`. Pass `inputs: {}` for text alone,
or omit `inputs` if the reference counts are unknown. The result lists matching
`models` and, for filtered searches, `exclusions` with reasons. The read-only
Claude directory retains `get_quick_models` and `get_quick_tasks`, its `items`
response and a subset of controls.

For image discovery, `image_intent` accepts `masked_edit`, `high_resolution`,
`typography`, `portrait`, `stylized` or `multiple_references`. Omit it from quotes
and submissions. When a match stands out, `recommended_model_id` and
`recommendation_reason` explain the choice. For video, `default_model_id`
identifies Seedance 2.5 when it matches the filters.

Use the returned settings and actual reference files for an approved
submission. Discovery checks catalog constraints only. It does not inspect
files, check account benefits, quote credits or reserve a generation.

**Audio Studio**

Use the full MCP connection over stdio or authorized HTTP. Audio Studio keeps
personal voices and recordings under the user and organization. MCP shows
only your own audio tasks. The read-only directory omits Audio Studio.

1. Call `get_models` with `media_type="audio"` for current models and limits. For general preset narration, use `default_model_id` (`seed-tts-3.0` when available) if it fits the chosen voice and settings. Read `models[]` by `kind` (`speech` or `voice_change`). For voice cloning, check `clone_vendors`. Use `get_audio_voices` for preset previews or your cloned voices.
2. For voice change or cloning, use `upload_audio` with an authorized recording. Keep the returned `recording` receipt. For video references, use the regular material upload flow.
3. Call `get_quote` with `media_type="audio"` and a `request` of kind `speech`, `voice_change` or `voice_clone`. After the user approves the settings and estimate, submit `create_audio` once with the same request, billing and `confirmed=true`. Cloning also requires explicit confirmation of voice rights.
4. Wait for new recordings with `jobs_wait` using indexed recording IDs. Use `get_tasks` for history or the finished MP3’s `output_url`. To reopen a recording, call `show_quick_result` with `media_type="audio"` and `job_id`. Check clone status with `get_audio_voices` and the returned voice ID.

**Marketing Studio** (template-driven Video Ads)

- Match a published example with `get_marketing_templates`. UGC and Commercial each contain template groups with one or more examples. Keep the chosen example's exact ID.
- For optional openings, use `get_hook_presets`. Pass `marketing_template_id` to find compatible Hooks or omit it to browse openings first. Present choices in chat and keep the selected `hook_id`. Browsing and selection never authorize generation.
- Open `open_marketing_studio` with the selected example and preserve its draft. Quote the resulting configuration with `get_marketing_quote`. Check the product, presenter, prompt, opening, settings and cost. After approval, submit that exact configuration once with `create_marketing_video`.
- Review results with `open_marketing_result` or use `get_studio_generation_status` for text-only progress.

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

Most tools use `verb_object` names. The wait tool is `jobs_wait`. Use plural objects for list/search, singular objects for exact reads. Upload/import tools return material references. Create/update/delete tools change library objects. Opening a Studio or requesting a quote never submits a generation.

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

Query tools use `get_*`; creation tools use `create_*`. Collections use plural nouns and individual quotes use singular `quote`. `get_avatars` always returns `items`, including an exact `avatar_id` lookup. Interactive cards, pickers and results use `show_*`.

Additional tool migrations (refresh the connection after upgrade):

| Previous name | Current name |
| --- | --- |
| search_avatars | get_avatars |
| list_workspaces | get_workspaces |
| list_quick_models / get_quick_models / get_audio_catalog | get_models with media_type |
| get_quick_quote / get_audio_quote | get_quote with media_type |
| list_quick_tasks / get_quick_tasks / get_audio_tasks | get_tasks with media_type, read items |
| get_quick_task_lineage | get_tasks with media_type, job_id and include_attempts=true |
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
| open_hook_presets | open_hook_presets |
| open_marketing_presets | open_marketing_presets |
| open_marketing_result | open_marketing_result |
| open_marketing_studio | open_marketing_studio |
| open_quick_result | show_quick_result |
| open_recast_result | show_recast_result |
| open_recast_showcases | show_recast_showcases |
| open_recast_studio | show_recast_studio |
