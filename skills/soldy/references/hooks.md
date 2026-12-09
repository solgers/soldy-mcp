# Hooks Studio

Use Hooks to preview published ad openings and carry the selected opening into a Marketing ad. Keep the product, presenter and requirements already supplied. Reference the opening by its real Hook ID.

| Request | Action |
| --- | --- |
| Write opening lines | Deliver the copy in chat. |
| Browse openings or reopen the picker | Call `open_hook_presets` once. Show the full published catalog. Pass an existing `selected_template_id` for the handoff after selection. |
| Recommend an opening for this ad | Use `get_hook_presets`. If a template is selected, pass `marketing_template_id`. Match the product and opening effect, explain your recommendation and provide the actual preview link. Let the user choose. |
| Change the opening on the current ad | Use the Hook picker inside the Marketing creation panel. The picker shows openings that fit the current template. |

A click keeps the selected Marketing template and existing materials, settings and prompt. If no template is selected, the card opens the Marketing preset picker with the Hook selected. Continue in the same card.

For a selection made in chat, use the catalog's Hook ID. If no template has been chosen, offer the preset picker. Keep an existing pairing even when it is not recommended. The card lets the user change the pairing before requesting a quote. When continuing in chat, carry the picker's configuration, including empty material lists and empty shot plan. Treat `display_prompt` as a public description of the effect. Keep it separate from the user's instructions.

Adding, changing or removing a Hook updates the configuration. Check the duration for the new combination. For a full ad, follow the [Marketing workflow](marketing.md) for quoting and approval. If cards are unavailable, return candidates and preview links from the catalog. If the catalog cannot be read, say so. For a standalone opening, first check whether the current connection supports generating it.

The standalone picker uses the website category tabs: Recommended, New, Creator's Angle, Unexpected Moments, Visual Tricks, and Spectacle Openings. Omit `category` for Recommended. Keep the current draft when switching categories; browsing does not select a Hook.
