# Recast Studio

Use a reference clip to guide a remake. Identify which shots, actions, pacing or creative structure to keep and which people, products or scenes to replace. A capability question only needs an explanation.

## Choose the original

1. Reuse the selected reference or the clip the user provided. If there are several, use the specified version, order or current selection. Clarify only if the choice is still ambiguous.
2. Confirm the original from the user's request and attachments. When the intended video is clear, use it directly. Pass the host attachment in `file`, a readable local path in `local_path` (stdio only), or an accessible HTTPS video in `source_url` to `import_recast_video`. Reuse an existing import. If processing, check `get_recast_reference` for its ready `template_id`. If the file is unreadable or import fails, explain the actual problem in chat and ask only for the missing or corrected input.
3. If the user asks to browse, or wants to start without supplying or selecting an original, call `show_recast_showcases` once. Show the first three Explore examples, or Trending if requested. View more opens the full Recast catalog in the same environment. For text-only clients, provide actual previews and the Studio link. Selecting a showcase opens its creation settings on the same card with the returned `template_id`, original and example assets. In chat, keep the same selection.

## Open or edit the creation panel

Once the original is ready, call `open_recast_studio` with its `template_id`, current replacement images, instructions and explicit settings. Open the panel even when replacements are still empty. When reopening, carry forward the latest full configuration. If cards are unavailable, show the same draft in chat. Explain any source restriction and let the user choose a suitable clip or change the settings. Do not trim or switch models without permission. Opening the panel does not authorize generation.

## Map replacements

Map each source object to its replacement using the user's description, visible frames and bound assets. “Replace the person on the left with her” keeps the other person, product and scene. “Use my product and keep the presenter” replaces only the product. If two people could be the target, ask which one. If frames are unavailable, use the supplied description or ask the user to identify the target.

Honor image order, asset roles and requests to keep example assets. “Keep the original presenter” removes the person replacement and related instructions. Text-only edits can use an empty image list. Recheck mappings when the original changes. To revise a version, inherit that version's original, assets and settings and apply the requested changes. Use a previous output as the new original only when requested. Identify any inputs that cannot be recovered.

For chat edits, use a supported creation-panel tool that accepts the full updated configuration. If the connection only provides the showcase picker, keep the updated configuration in text or direct the user to the existing card. Do not reopen the catalog as a substitute or require another original selection. Changes to an already submitted task require a new quote and approval.

## Submit and view results

When `free_trial.available` is true, tell the user how many free Recast generations remain, in both card-assisted and text flows. The card offers **Use free generations**. In chat, offer it alongside the credit estimate. If selected, quote with `use_free_trial: true` and show the zero-credit estimate before submission. Free output supports up to 720p. Confirm a change if the user requested 1080p. Preserve the approved billing choice on submit. If it expires or is rejected, stop and ask before switching to credits. Never promise a free generation when eligibility is unknown.

The creation card updates the estimated credits as the configuration changes. Clicking the priced Generate button submits `generate_recast_video` with the current configuration. Soldy determines the actual charge at acceptance. Changes to the configuration, workspace or displayed estimate before submission require a fresh quote and click.

In chat, call `quote_recast_generation` for the final original, replacements and settings. Show those details, the workspace and estimated credits. After approval, pass the approved original, replacement images, instructions and settings to `generate_recast_video` once. Use the [Soldy interaction rules](../SKILL.md) for the receipt and subsequent requests. Use `get_studio_generation_status` for a text update and `get_recast_generation` for preview or download. Both use the existing task ID.
