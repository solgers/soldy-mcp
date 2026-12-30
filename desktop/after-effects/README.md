# Soldy After Effects MCP

The standalone connector exposes project inspection, permitted edits and rendering.
It bundles the [Kumo runtime](https://github.com/kumoproductions/mcp-aftereffects) at 0.3.3 under its MIT license. It contains no Soldy workflows or local
guide lookup. Creative directions are managed separately in the Soldy
catalog.
The host loads them through the remote Soldy MCP when available. If a
requested workflow is unavailable, report it. The local tools remain usable.

## Migrating from 0.2.0

Version 0.3.0 removes the offline `ae_get_skill` tool. Clients can request
published workflows through Soldy's separate `load_skill` tool. The local
server does not publish or install these workflows. Refresh the local
connection to discover the new tool list. The adapter contract remains
`soldy-ae/1`. The optional scene builder requires `soldy-motion/1`.

## Install from npm

Use Node.js 24+ and Bun on the AE computer. The first install needs registry
access for the package and dependency metadata. Install in a dedicated,
versioned directory and keep it in place while registered. From that directory run

```sh
bun add --exact --ignore-scripts @soldy_ai/after-effects-mcp@0.3.0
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

The doctor command checks the package without starting After Effects.
For live checks use a clean, saved trial project. Verify `ae_catalog` and
`ae_project_info` before editing. The optional macOS scene builder also
requires the absolute workspace directory and expected project path
after `--edit`, a local AE 2027 installation and FFmpeg.

## Local checks

Use Node 24 and Bun. From the runtime directory run

```sh
bun install --frozen-lockfile --ignore-scripts
node cli.mjs doctor
node check.mjs
export WORK="$(mktemp -d)"
node pack.mjs "$WORK"
tar xzf "$WORK/"*.tgz -C "$WORK"
node check.mjs --installed "$WORK/package"
```

The checks exercise fresh stdio sessions and do not edit an AE project.
Use a persistent install path when registering with a client. Run
`node cli.mjs config` inside the installed package to print the inspection
configuration or `node cli.mjs config --edit` to opt into editing.
`AE_MCP_READONLY=1` always forces inspection. Refresh the client and inspect
`ae_catalog` and `ae_project_info` before working. Use a single connection
to a saved disposable project during tests. AE scripting permissions for
file access also allow network access. Keep unrelated projects closed.
