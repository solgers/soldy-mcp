# Connect another client to Soldy

Use https://mcp.soldy.ai/mcp for the hosted production service. Select a workspace in the OAuth consent screen. Start with tool discovery only. Image and video generation spends workspace credits.

## Gemini CLI

From the public soldy-mcp checkout, use `gemini extensions install ./config-examples/gemini`. Review the remote server and open `/mcp` to check its status. For release, archive only the contents of this folder with `gemini-extension.json` at the archive root. Keep the repository's separate admin skill out of the extension. Gallery indexing also requires the `gemini-cli-extension` GitHub topic.

## DeepSeek Harness

Follow the [Desktop and Web instructions](deepseek/README.md) to install `@soldy_ai/cli` from npm or a local checkout. The host needs `npx` on its PATH.

## Kimi Code

Merge the `soldy` entry from [kimi/mcp.json](kimi/mcp.json) into your MCP configuration. Keep existing servers. You can also use `/mcp-config`, choose HTTP and enter the production URL.

## Hermes Agent

Follow the [Hermes plugin guide](https://github.com/solgers/soldy-mcp/tree/main/plugins/hermes) for installation and OAuth. For a direct connection without the plugin, run `hermes mcp add soldy --url https://mcp.soldy.ai/mcp --auth oauth` and review the consent request. See the [catalog release checklist](hermes-catalog.md) for publication.

## NanoClaw

Use the [NanoClaw setup guide](nanoclaw/README.md) to draft a product brief in Claude Code on the host. Keep Soldy credentials and workspace details out of group conversations.

## Paperclip

Use the [Paperclip setup guide](paperclip/README.md) to authorize a workspace, restrict paid actions and test the connection.

## Other clients

For Claude Code, Cursor and Codex see the [plugin guide](../plugins/soldy/README.md). Perplexity users can import the [plugin folder](https://github.com/solgers/soldy-mcp/tree/main/plugins/soldy) as a custom plugin. For a client that imports skills separately, choose only [skills/soldy](../skills/soldy/SKILL.md). A skill alone does not provide a connection or credentials.

The local and staging examples target non-production environments. Never paste access tokens into a prompt or commit them to a shared configuration.
