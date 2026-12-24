# Soldy MCP for AI assistants

**Start with the [Soldy CLI](https://www.npmjs.com/package/@soldy_ai/cli).** It includes the Soldy Model Context Protocol (MCP) server. Use this command in a local MCP client with Node.js 20 or later.

```sh
npx -y @soldy_ai/cli mcp
```

Already running `npx -y @soldy_ai/mcp`? Keep your configuration. This package starts the same server through the matching CLI version. You only need one connection.

## Choose your client

- **Claude Code** — `claude mcp add soldy -- npx -y @soldy_ai/cli mcp`
- **Codex** — `codex mcp add soldy -- npx -y @soldy_ai/cli mcp`
- **Claude Desktop, Cursor or Gemini CLI** — merge the entry below into your MCP settings.
- **ChatGPT or Claude on the web** — use the [hosted connector](https://soldy.ai/mcp) where custom MCP connections are available. The server URL is `https://mcp.soldy.ai/mcp`.

```json
{
  "mcpServers": {
    "soldy": { "command": "npx", "args": ["-y", "@soldy_ai/cli", "mcp"] }
  }
}
```

Reconnect and sign in through your browser. Ask your assistant to list available models before generating. See [more client guides](https://github.com/solgers/soldy-mcp/blob/main/config-examples/clients.md) for Hermes Agent, DeepSeek Harness and Kimi Code.

## Try a product ad

- **Product photo to video** — “Turn my espresso machine photo into a vertical video ad. Compare Seedance 2.5, Kling 4.5 Preview and Meta Muse Video 2 for this reference. Show the credit estimate before generating.”
- **UGC from a product URL** — “Read this product page and draft a first-use demo. Flag claims that need evidence and tell me which photos to add.”
- **Reference video** — “Use Recast Studio to adapt this reference ad I own for my product. Keep the opening and pacing. Show me the proposed changes first.”

For product stills, ask about Nano Banana 3, GPT Image 2.5 or Seedream 5.5. For voiceovers, ask for available voices and a preview. Model availability and input limits vary by workspace and mode.

[Use the CLI for scripts, quotes and task tracking](https://www.npmjs.com/package/@soldy_ai/cli) · [Full setup guide](https://github.com/solgers/soldy-mcp#readme)
