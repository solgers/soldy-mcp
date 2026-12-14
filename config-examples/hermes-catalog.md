# Releasing Soldy to the Hermes plugin catalog

Use a clean checkout of the [public repository](https://github.com/solgers/soldy-mcp) after the MCP sync has finished. Confirm that the selected commit contains the reviewed [Hermes package](https://github.com/solgers/soldy-mcp/tree/main/plugins/hermes). From that checkout run the following checks with Hermes Agent 1.0.3 or later.

```sh
git status --short
git rev-parse HEAD
bun test tests/hermes-plugin.test.ts
hermes plugins validate plugins/hermes --install-deps
```

Resolve validation failures and review scan warnings. In a clean Hermes profile, install the exact public commit. Verify browser sign-in, the selected workspace and the tool count reported by the login command. Stop before starting a generation.

```sh
hermes plugins install solgers/soldy-mcp/plugins/hermes --ref "$(git rev-parse HEAD)" --enable
hermes mcp login soldy
```

An owner or major contributor can then follow the [catalog submission guide](https://hermesagent.com/docs/developer-guide/plugins/catalog-submission). Add only `plugin-catalog/soldy.yaml` to a PR against `NousResearch/hermes-agent`. Replace `PUBLIC_SHA` below with the full 40-character commit printed above. Use the public repository's commit even when the package also exists in a monorepo.

```yaml
name: soldy
title: Soldy
repo: https://github.com/solgers/soldy-mcp
sha: "PUBLIC_SHA"
subdir: plugins/hermes
version: "0.1.0"
requires_hermes: ">=1.0.3"
maintainer: Soldy
tier: community
category: tools
docs_url: https://soldy.ai/mcp
description: >-
  Create product ads, compare opening hooks and recreate authorized reference videos.
  The configuration-only plugin connects to https://mcp.soldy.ai/mcp over Streamable HTTP.
  Hermes handles browser OAuth and stores tokens in the active profile.
  Tool arguments, prompts and supplied media go to Soldy, which can record usage metadata.
  Tool results can reach the user's model provider.
  Tools and workflow instructions are served remotely and may change independently of the pin.
  Tools can change or delete workspace content and spend credits on generation.
  The plugin sets trust to untrusted. Approval prompts can include read-only tools.
  The plugin runs no local code or background service.
known_issues:
  - "After enabling the plugin, run hermes mcp login soldy to authorize a workspace."
capabilities:
  provides_tools: []
  provides_hooks: []
  provides_middleware: []
  requires_env: []
```

From the same public checkout, validate the prepared entry before opening the PR.

```sh
hermes plugins validate plugins/hermes --install-deps --catalog-entry /path/to/hermes-agent/plugin-catalog/soldy.yaml
```

Include the data flow, permissions, credit use and validation results in the PR description. The capability lists describe local registrations. The server advertises remote tools at connection time. Each later pin change requires a new review.
