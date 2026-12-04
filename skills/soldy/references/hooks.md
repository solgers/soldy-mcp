# Hooks Studio

Use Hooks to preview published ad openings and carry the selected opening into a compatible Marketing ad. Keep the product, presenter and requirements already supplied. Reference the opening by its real Hook ID.

| Request | Action |
| --- | --- |
| Write opening lines | Deliver the copy in chat. |
| Browse openings or reopen the picker | Call `show_hook_presets` once. Show the full published catalog. Pass an existing `selected_template_id` for the handoff after selection. |
| Recommend an opening for this ad | Use `list_hook_presets`. If a template is selected, pass `marketing_template_id`. Match the product and opening effect, explain your recommendation and provide the actual preview link. Let the user choose. |
| Change the opening on the current ad | Use the Hook picker inside the Marketing creation panel. The full catalog can be previewed, and the picker indicates which openings work with this template. |

Selecting a card opens `open_marketing_studio` with its named target template and existing assets. Prefer a compatible template already selected. Continue in the panel the card opened. A Hook with no compatible template is preview-only.

For a selection made in chat, use the catalog's Hook ID. If no template has been chosen, match a compatible one. Explain any conflict and ask which selection to keep. Treat `display_prompt` as a public description of the effect. Keep it separate from the user's instructions.

Adding, changing or removing a Hook updates the configuration. Check the duration for the new combination. For a full ad, follow the [Marketing workflow](marketing.md) for quoting and approval. If cards are unavailable, return candidates and preview links from the catalog. If the catalog cannot be read, say so. For a standalone opening, first check whether the current connection supports generating it.
