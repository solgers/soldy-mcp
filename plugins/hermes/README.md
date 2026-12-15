# Soldy for Hermes Agent

Create a product ad from a photo, compare opening hooks or recreate a clip you have permission to use.

## Connect

Use Hermes Agent 1.0.3 or later. Run `hermes mcp get soldy` to check for an existing manual entry. If one exists, it overrides the plugin, including its approval settings. Keep just one connection and verify its URL and trust policy before signing in.

```sh
hermes plugins install solgers/soldy-mcp/plugins/hermes --enable
hermes mcp login soldy
```

Sign in through your browser, check the Soldy workspace and review the requested permissions. Hermes manages the OAuth credentials in your local profile. Keep tokens out of chat and configuration files.

Check the tool count printed by `hermes mcp login soldy`. In a new Hermes CLI session, open `/mcp` and select `soldy` to inspect its tools. Plugin servers can be missing from `hermes mcp list` and `hermes mcp get` even after successful installation. To verify access, ask “Use Soldy’s get_workspaces to show my connected workspace. Do not generate anything.”

## What leaves your machine

The plugin contains configuration only. It runs no local code or background service. Hermes sends tool arguments, including prompts and any media you supply, to `https://mcp.soldy.ai/mcp`. Tool results, including workspace and media information, can reach your model provider. Soldy can record connection and tool usage metadata. The server supplies the tools and the workflow instructions returned by `load_skill`. These can change independently of the plugin version.

Tools can upload assets, change or delete workspace content and spend Soldy credits on generation. The plugin sets `trust: untrusted`. Expect approval prompts for write operations. Depending on your Hermes version and saved approvals, a read-only call can also prompt. Check the workspace, inputs and credit estimate before approving a generation.

[Setup](https://soldy.ai/mcp) · [Support](https://soldy.ai/help) · [Privacy](https://soldy.ai/privacy) · [Terms](https://soldy.ai/terms)
