# Connect Soldy to Paperclip

## Connect a workspace

1. In Paperclip, choose [Connect your own MCP server](https://docs.paperclip.ing/connectors/custom-mcp-servers/). Enter `https://mcp.soldy.ai/mcp` and select **Check link**.
2. Limit access to the intended agents. Sign in with Soldy and approve one workspace. Paperclip registers its OAuth client automatically. Reconnect to choose a different workspace.
3. Before enabling agents, set writes and destructive actions to **Ask first** or **Off**. Review `create_image`, `create_video`, `create_audio`, `create_image_batch`, `create_video_batch`, `create_audio_batch`, `create_marketing_video`, `create_recast_video`, `retry_quick_task`, `finalize_quick_draft` and `delete_quick_task` individually. Generic connections may classify actions differently. Leave card-only actions off in text clients.
4. Test `get_workspaces`. Verify the workspace, then list templates with `get_marketing_templates`. For images, video or audio, pass `media_type` to `get_models`, `get_quote` and `get_tasks`. Batch quotes and task reads do not start jobs. Approve uploads and generation separately after checking the media, plan and credit estimate. For a batch, check all requests and the total. Repeating the batch can incur new charges.

Agent prompts, tool arguments and supplied media go to Soldy. Workspace access includes existing assets and task results. To remove agent access, disconnect the connection in Paperclip and verify that the agent cannot use it again.

## Prepare a native catalog contribution

These files are candidate inputs for [Paperclip's remote MCP catalog](https://github.com/paperclipai/paperclip/blob/master/doc/connections/tracks/remote-mcp.md). For personal setup, use the URL above. Live sign-in through Paperclip and public listing are pending.

- Run `node --import tsx --test tests/paperclip.test.ts` from the MCP repository. Review changes to each tool's behavior before updating its risk. The test discovers tools locally without invoking them.
- Copy [soldy.json](soldy.json) to `scripts/app-definition-overrides/soldy.json` in a clean Paperclip checkout. Add [permission-review.json](permission-review.json) to the `methods` array in `doc/connections/tool-method-permission-reviews.json`. Keep the explicit scopes for workspace access and token refresh.
- Copy the [official Soldy mark](https://github.com/solgers/soldy-mcp/blob/main/plugins/soldy/assets/logo.png) to `ui/public/brands/apps/soldy.png`. Register the asset in the adjacent manifest with slug `soldy` and provider `Soldy`.
- Add `soldy` to the connectable catalog in `packages/shared/src/app-definitions.ts`. Include it in the existing **Ask first** group for writes and destructive actions. Risk labels alone do not enable approval. Test the defaults, URL match and grant in the upstream catalog suite.
- Run `pnpm connections:ingest-app-definitions --definitions-only` and `node scripts/check-app-brand-assets.mjs`. Inspect generated changes for unrelated providers. Run the [upstream checks](https://github.com/paperclipai/paperclip/blob/master/doc/connections/CONNECTOR-PLAYBOOK.md) before opening a PR.

On an isolated Paperclip instance, verify sign-in, discovery, allowed reads and a denied operation. Use only an approved test workspace. Verify that the approval queue stops generation before it spends credits, then cancel. Check catalog refresh, token rotation, removal, reconnect and redacted audit records. Record each result separately. A local catalog test cannot verify those steps.
