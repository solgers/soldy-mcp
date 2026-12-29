---
name: localization-motion
description: Localize animated text while preserving the original video timing. Use only for an explicit /localization-motion request.
---

# Localize animated type

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Record each text cue, time span, layout, brand spelling and animation path. Confirm the target locales. Keep identifiers, numbers and offers unchanged. Use translated copy with checked glyphs and reading direction.
2. Use a clean plate or text-free source and rebuild each title as a separate timed overlay. If words are baked into moving footage and cannot be removed cleanly, request the original layers or a clean plate. Avoid generative spelling for final type.
3. Measure the longest translated line and adjust breaks before scaling. Match entrance and exit frames. Return one labeled video per locale with the source sound. Inspect every visible string and check for remnants of the source language.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Inventory visible text, language variants, brand terms, line breaks, animation cues and source timings. For baked-in titles, obtain clean backgrounds or agree on reconstruction. Do not cover moving text with an opaque rectangle by default.
3. Use `comp.duplicate` per locale. Duplicate shared nested comps along each changed branch and use `layer.replace_source` on the copy. Verify source IDs. Stop if expressions, keyed text or external data still reference a shared source.
4. Translate only the agreed text. Check names, amounts and units. Use `font.check_glyphs` before `text.set_content`. Compare `text.measure` with safe bounds. Adjust breaks and spacing before reducing size. Check reading direction and per-character reveal timing.
5. Compare each variant's first, longest and last title with the source timing. Check for clipping, fallback fonts and contamination across locales. Save distinct outputs and flag untranslated artwork.
