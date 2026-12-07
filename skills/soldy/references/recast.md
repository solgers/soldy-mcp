# Recast Studio

Use a reference clip to guide a remake. Identify which shots, actions, pacing or creative structure to keep and which people, products or scenes to replace. A capability question only needs an explanation.

## Choose the original

1. Reuse the selected reference or the clip the user provided. If there are several, use the specified version, order or current selection. Clarify only if the choice is still ambiguous.
2. For an original, pass one input to `import_recast_video`: a host attachment in `file`, a path readable by the local connection in `local_path`, or an HTTPS video in `source_url`. Use `get_recast_reference` to obtain its `template_id`. Reuse a known template ID directly. If the attachment cannot be read or the user wants to choose a file, call `show_recast_video_upload` once. Keep its returned `reference_id` and the replacement assets. Do not reimport the file or ask for a public URL.
3. If the user asks to browse, or wants to start without supplying or selecting an original, call `show_recast_showcases` once. Show the first three Explore examples, or Trending if requested. View more opens the full Recast catalog in the same environment. For text-only clients, provide actual previews and the Studio link. Selecting a showcase opens its creation settings on the same card with the returned `template_id`, original and example assets. In chat, keep the same selection.

## Continue after an original upload

When the upload card reports a ready original and asks to continue, stay in chat. Reuse its template ID, the earlier edit request and the assets already supplied. If no edit was specified, ask one short question about what to change. If the target is clear but a required replacement is missing, ask only for that asset. A text-only edit needs no image. When all inputs are ready, call `quote_recast_generation` and wait for explicit approval of that quote. Uploading, reaching ready and resuming chat do not authorize generation. Do not reopen the upload, showcase or creation card for this handoff.

## Map replacements

Map each source object to its replacement using the user's description, visible frames and bound assets. “Replace the person on the left with her” keeps the other person, product and scene. “Use my product and keep the presenter” replaces only the product. If two people could be the target, ask which one. If frames are unavailable, use the supplied description or ask the user to identify the target.

Honor image order, asset roles and requests to keep example assets. “Keep the original presenter” removes the person replacement and related instructions. Text-only edits can use an empty image list. Recheck mappings when the original changes. To revise a version, inherit that version's original, assets and settings and apply the requested changes. Use a previous output as the new original only when requested. Identify any inputs that cannot be recovered.

For chat edits, use a supported creation-panel tool that accepts the full updated configuration. If the connection only provides the showcase picker, keep the updated configuration in text or direct the user to the existing card. Do not reopen the catalog as a substitute or require another original selection. Changes to an already submitted task require a new quote and approval.

## Submit and view results

The creation card updates the estimated credits as the configuration changes. Clicking the priced Generate button submits `generate_recast_video` with the current configuration. Soldy determines the actual charge at acceptance. Changes to the configuration, workspace or displayed estimate before submission require a fresh quote and click.

In chat, call `quote_recast_generation` for the final original, replacements and settings. Show those details, the workspace and estimated credits. After approval, pass the approved original, replacement images, instructions and settings to `generate_recast_video` once. Use the [Soldy interaction rules](../SKILL.md) for the receipt and subsequent requests. Use `get_studio_generation_status` for a text update and `get_recast_generation` for preview or download. Both use the existing task ID.
