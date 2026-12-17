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

The smoke test checks the following read-only operations.

- `client.listTools()` verifies tool discovery.
- `get_models` and `get_tasks` each run with `media_type` set to `image`, `video` and `audio`. Every task list must include `items`. The audio catalog must provide speech, voice change and cloning options.
- `get_marketing_generations` and `get_marketing_templates` check Marketing Studio history and templates.

## Local batch checks

From the repository root, run `cd tests && bun run bin/run.ts mcp-media-queries && bun run bin/run.ts mcp-audio-studio`. These scenarios use fixture responses to check model selection, approval, per-entry outcomes and task reads without spending credits.

## What is skipped

The smoke test skips paid creation. Use top-level `count` for identical settings and batch tools for different settings. Show the estimate and obtain approval for the configuration and quantity before submitting.

- `create_video`, `create_image`, `create_audio`
- `create_video_batch`, `create_image_batch`, `create_audio_batch`
- `create_marketing_video`

## Exit code

`0` if every non-skipped step passed, `1` otherwise.
