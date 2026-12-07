# Marketing Studio

Use product assets and the user's goal to match a published ad template. Templates determine required assets and Hook support. For a request to recreate an existing clip's shots or pacing, use [Recast](recast.md).

## Choose a template

Read `list_marketing_templates` for real IDs, sample videos, asset requirements and supported formats. Based on the product photo or accessible product information, consider a detail shot, demonstration, try-on, unboxing or presenter-led ad. Use substantiated product claims. Clarify the variant only when the intended product is unclear.

- For “how should I film this?”, explain the strongest match and prefill the panel if there is a clear first choice. Otherwise suggest a few concrete directions. For copy or ideas only, deliver text.
- To browse, reopen or change templates, call `show_marketing_presets`. Show published templates in catalog order, three per page. Carry the existing product, presenter, Hook, requirements and explicit settings forward. Browsing covers the whole catalog regardless of Hook, assets or duration. After selection, check Hook compatibility in the creation panel. If the pairing is not recommended, keep the selected Hook and template and ask the user to change the template or change or clear the Hook before quoting.
- For “use this,” reuse the current selection. When the user wants an ad but has not chosen a template, match it using their goal, assets and format. Ask them to choose only when the differences materially affect the result and there is no clear first choice.

## Open or edit the creation panel

Call `open_marketing_studio` with the complete configuration. Populate the selected template, assets, Hook, requirements and explicit settings from the conversation. Use supported defaults for unspecified settings. To reopen or edit, merge changes into the latest full configuration before calling the tool. Sending only changed fields can reset the others. Return to this panel after choosing a Hook. Reopening does not replace a historical card or submit a task. Edits to a submitted version prepare a new version for approval.

Use one product in `products` and one selected presenter in `presenters`. Replacing either swaps the selection. Keep the actual asset ID, accessible URL and thumbnail. Resolve a product link with `product_parse_url`. Use `avatar_search` and reuse its returned `reference`; for an exact lookup pass `avatar_id` alone. Reuse valid upload receipts. A filename without a Studio-readable reference is still missing.

The panel previews the selected template on the left and shows supplied and missing assets on the right. Require a presenter only if the template does. Keep the editable shooting prompt and any user-supplied instructions visible and distinct. Display the Hook description separately. The panel can open before all required assets are ready. Use its latest returned configuration after edits. If cards are unavailable, present the same configuration, real previews and missing inputs in chat.

## Submit and view results

Use [Hooks](hooks.md) to verify compatibility and duration when an opening is selected. Quote the final configuration with `quote_marketing_generation`. The card shows the cost on Generate. A click confirms that configuration and displayed cost. In chat, show the configuration, workspace and actual quote first. On approval, submit `generate_marketing_video` once with the approved `configuration`. Get fresh approval when the configuration or estimate changes. If quoting, authorization or generation is unavailable, retain the configuration and explain the limit.

Follow the interaction rules in the [Soldy entry skill](../SKILL.md). Reply to a chat submission using the receipt. Use `get_studio_generation_status` for text status and `get_marketing_generation` for the result card. Use `list_marketing_generations` for history. Reuse the existing task ID throughout.
