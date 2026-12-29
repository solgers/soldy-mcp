# Soldy After Effects MCP

The `@soldy_ai/after-effects-mcp` package provides seven Soldy
workflows, two connection and delivery references, and eleven internal guides through `ae_get_skill`. It includes a pinned
[Kumo runtime](https://github.com/kumoproductions/mcp-aftereffects) and its
dependencies. The local skill lookup needs no network, account or running AE.
It does not provide offline inference, Adobe licensing or hosted media generation.

## Install from npm

Use Node.js 24+ and Bun on the AE computer. The first install needs registry
access for the package and dependency metadata. Install in a dedicated,
versioned directory and keep it in place while registered. From that directory run

```sh
bun add --exact --ignore-scripts @soldy_ai/after-effects-mcp@0.2.1
bun run soldy-after-effects doctor
bun run soldy-after-effects config
```

Use the printed configuration in a local stdio client. For Codex the operator
can instead run `bun run soldy-after-effects install-codex` once. This adds
`soldy-after-effects` to the selected profile and refuses to replace an existing
entry. Do not register an unpacked copy in a temporary directory for daily use.

Both commands default to inspection. To request edits in a dedicated session,
the operator can append `--edit` to `config` or an initial `install-codex`.
`AE_MCP_READONLY=1` overrides the edit flag. Keep only one active AE connection
per session. Refresh the client after configuration changes.

## Verify

1. `doctor` checks the local package and adapter contract without opening AE.
2. Call `ae_get_skill` with no arguments for the index, then with
   `{"command":"/use-after-effects"}`. For its shared project guide pass
   `{"command":"/use-after-effects","file":"references/connector.md"}`.
   Use the returned local references, even if a hosted catalog is also available.
3. Confirm `ae_catalog` reports `soldy-ae/1`. For live use, open a disposable
   project in licensed After Effects on macOS or Windows. Review macOS Automation
   and AE scripting permissions locally. The connector uses a local file mailbox.
   The AE setting for file writes also grants scripts network access.
4. Call `ae_project_info` to verify live access. Inspect mode excludes edits and
   file exports. Edit mode still requires trusted clients. Verify the target and
   any queued jobs before writing or rendering.

## Shared authoring guidance

The offline index keeps the seven existing `skills` entries and adds a separate
`guides` list. Keep using `command` and optional `file` for the existing entries.
Use `name` and optional `reference` for the new guides. For example,

```jsonl
{"command":"/localization-motion"}
{"name":"ae-clean-rig"}
{"name":"ae-clean-rig","reference":"references/14-localization-typography.md"}
```

Illustration, localization, product walkthroughs and whiteboard work share
the authoring guide. Its 42 topic pages and eight companion guides are
selective reading. Use the complete listed reference path including subfolders.
Shot composition and cleanup have independent guides. Setup and inspection
alone never require editing. These are Soldy instructions. The adapter retains
the same operations and permission model. A guide does not add new AE APIs.
For example, manual Puppet pins and portable project collection can still
require desktop work.

## Build and test from source

Run `node runtime/pack.mjs /absolute/output/directory` from the source tree.
The build runs a frozen Bun installation in a temporary directory, embeds
only the approved Markdown documents, checks the catalog, and packs the
dependencies. Append `--release` to prepare a public registry tarball.
The source manifest stays private. Building excludes evaluation cases and does not publish. The hosted
guides still use `load_skill`. The package translates their references to
`ae_get_skill` when building the offline snapshot. Rebuild to ship guide edits.

To test, copy the source directory outside the monorepo. In that copy run

```sh
cd runtime
bun install --frozen-lockfile --ignore-scripts
node check.mjs
node check.mjs --installed /absolute/path/to/node_modules/@soldy_ai/after-effects-mcp
```

These checks use temporary clients and do not edit a project. They compare
the returned guides with the source, test denied calls and verify the operation
catalog. Never enable arbitrary eval or use the upstream version probe on a
user project. That probe can change the dirty flag.

## Upgrade and rollback

Update the dependency pin, adapter and lockfile together in a new versioned
directory. Check all seven guides and the desktop trial below. For a breaking
change, bump the contract in the adapter and guide together. Keep the prior
directory and matching guide available for rollback. Restart the stdio client
after switching versions. Do not point a published skill at a new contract
until its adapter is available.

## Desktop trial

1. Confirm that the local index lists the seven commands below.
2. Connect the standalone adapter in inspect mode. Review macOS Automation and
   AE scripting permissions locally. Open a disposable project.
3. Ask `/use-after-effects` to inspect the active comp. Check its identity, dimensions and frame rate. Only the operator may enable writes for a separate approved edit session. Keep evaluation disabled. Reconnect and recheck the target before editing.
4. Test each row with approved inputs. Compare rendered frames with the brief and review the full clip in motion. Reopen the new project to confirm editability and verify that the original remains unchanged. Never publish a card based solely on a catalog check.

| Command | Input for the first trial | Verify |
| --- | --- | --- |
| /use-after-effects | Two-layer title | Editable keys, legible hold, safe save |
| /illustration-animation | Layered figure | Stable pivots and contacts |
| /localization-motion | Editable title and translations | Independent variants, font coverage, matching timing |
| /saas-animation | Screens before and after an action | Cursor registration and exact UI states |
| /whiteboard-animation | Simple diagram paths | Reveal order and legibility |
| /shot-composer | Locked camera, foreground matte and insert | Occlusion, lighting and stable edges |
| /shot-cleanup | Stationary shot with clean donor frames | No flicker or changes outside the repair |

Moving plates may need external tracking, rotoscoping or background reconstruction. A flat reference may need vector reconstruction or layered artwork. Web-only clients require a separate local bridge. This trial does not provide a cloud AE runner.
