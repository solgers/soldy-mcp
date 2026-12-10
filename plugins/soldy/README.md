# Soldy for Codex, Cursor and Claude Code

Create product ads from photos, recreate a reference clip with authorized assets, or try a different opening hook.

## Connect

In Codex, install Soldy from the Git marketplace and open a new task.

```bash
codex plugin marketplace add https://github.com/solgers/soldy-mcp.git --ref main
codex plugin add soldy@soldy
```

In Cursor, enable the Soldy plugin.

In Claude Code, run these commands in the interactive prompt.

```text
/plugin marketplace add solgers/soldy-mcp
/plugin install soldy@soldy
```

Alternatively, connect directly from your terminal without installing a plugin.

```bash
claude mcp add --transport http soldy https://mcp.soldy.ai/mcp
```

Sign in to Soldy when prompted. Check the selected organization and review the requested permissions before allowing access. The plugin uses the hosted Soldy MCP server over HTTPS with OAuth. No local server or API key is required.

To test the connection, ask your client to list the available Soldy tools without calling them. If you already configured Soldy manually, disable the duplicate server before testing the plugin.

## Try it

> Plan a 9:16 ad from my product photo. Suggest three opening hooks and show the credit estimate. Wait for my approval before generating.

The connection can read generation tasks and create images and videos. Generation spends credits in the selected organization. Use only assets you have permission to use.
