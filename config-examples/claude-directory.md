# Soldy for the Claude directory

This is a submission draft for one remote, read-only MCP connector. The directory
entry is pending deployment, testing and review. Use the directory URL for this
submission. The separate custom connector at `https://mcp.soldy.ai/mcp` supports
creation and has its own authorization.

## Listing draft

| Field | Value |
| --- | --- |
| Name | Soldy |
| Short description | Find workspace media, browse templates and check task progress. |
| Production URL | `https://mcp.soldy.ai/mcp/claude` |
| Authentication | OAuth with PKCE, one selected Soldy workspace per connection |
| Access | Read-only. Requires a Soldy account with workspace access. |
| Links | [Support](https://soldy.ai/help) · [Privacy](https://soldy.ai/privacy) · [Terms](https://soldy.ai/terms) |

Use Claude to find existing product photos and avatars, compare template previews
and check which media tasks have finished. Ask for the available credit balance
to see the organization's remaining credits. The connector cannot generate,
upload, edit or delete media, change workspaces or spend credits.

## Review walkthrough

Sign in with a review account that has sample media and completed tasks. Select
one workspace, check the read-only disclosure and approve access. Tool inputs
go to Soldy over HTTPS. Responses can include workspace media links, task IDs,
status, template previews and the requested balance. Use non-sensitive samples.

| Try asking Claude | Expected tools and results |
| --- | --- |
| Which Soldy workspace is connected and how many credits are available? | `get_workspaces` shows the approved workspace and the organization balance. |
| Show my uploaded images and the last five Quick video tasks. | `get_studio_materials` and `get_quick_tasks` return existing records. An empty workspace can return empty lists. |
| Find the Recast template “Boutique Trio” and show me Marketing templates and opening clips. | `get_recast_templates`, `get_marketing_templates` and `get_hook_presets` return matches and available previews. |
| Which video models are available? Check the status of my existing Recast task using the ID I provide. | `get_quick_models` lists model metadata. `get_studio_generation_status` reads the stored task state and available output links. |

## Before submitting

1. Test `https://mcp-staging.soldy.ai/mcp/claude`, then the production URL, with
   a fresh Claude connection for each. Check OAuth discovery, consent, refresh,
   disconnect and workspace isolation.
2. Confirm that exactly the eight tools above are listed. Calling a creation or
   deletion tool must fail. Each path must reject tokens issued for the other connector.
3. Record a walkthrough with sample data and confirm the links and reviewer
   access. Submit only the read-only endpoint in the [Claude submission portal](https://claude.ai/directory/manage/new/plugin).
   Wait for approval before advertising directory availability.
