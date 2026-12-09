# Soldy MCP smoke test

Stdio integration test for the Soldy MCP server. Spawns the built server
(`dist/index.js`) as a subprocess, connects a real MCP `Client`, and exercises
read-only operations against the configured API.

## Setup

```bash
cd services/mcp
bun install
```

## Run

```bash
SOLDY_API_URL=https://staging-api.soldy.ai \
SOLDY_API_KEY=<your-key> \
  bun run test:smoke
```

The `test:smoke` script runs `tsc` (to emit `dist/`) and then `tsx tests/smoke.ts`.

## Distribution check

Run `bun run test:package` to build and unpack the distributable, start its declared stdio executable outside the checkout and read its HTML resources. This check runs before publication and uses no credentials or paid API calls.

## What always runs

Read-only & cheap endpoints:

- `list_tools`
- Quick Generator: `get_quick_models` and `get_quick_tasks`, each exercised with both media types.
- Marketing Studio: `get_marketing_generations`, `get_marketing_templates`
  (template drift check)

## What is skipped

The `_generate` tools spend credits and take minutes, so they are skipped by
default. Run them manually with the argument shapes printed in the skip notes:

- `create_video`, `create_image`
- `create_marketing_video`

## Exit code

`0` if every non-skipped step passed, `1` otherwise.
