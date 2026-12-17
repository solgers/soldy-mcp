# Media generation

Choose `media_type` by the requested output. Use it with `get_models`, `get_quote`, `jobs_wait` and `get_tasks`. For a script or prompt alone, return text. For an existing task, go straight to results.

| Output | `media_type` | Inputs |
| --- | --- | --- |
| Image or edit | `image` | Prompt, optional ordered images and a separate mask when supported |
| Video, including video with sound | `video` | Prompt and supported frame, image, video or audio references |
| Speech, changed voice or reusable voice | `audio` | Text and a voice, or an authorized private recording |

## Prepare the inputs

Check `get_models` for each new setup or change. Browse with just `media_type`. Honor compatible named models. Otherwise use `recommended_model_id` when available and explain `recommendation_reason` with the estimate. Compare `description` and optional `purpose` against the actual controls. Check Soldy options first on follow-ups. Use defaults only for unspecified settings. If the request cannot be met, explain the relevant limits or `exclusions` and offer alternatives. Ask before changing requirements, dropping references or splitting a generation.

### Images and videos

Send known constraints together. Specify `model` or `mode` when requested. Pass output seconds as `duration`, aspect ratio as `ratio`, resolution as `resolution` and other controls in `parameters`. For images, check top-level `count` against the model's allowed values. Choose a returned model, mode and input profile together.

- Set `inputs` to the reference counts by kind. Use `{}` for text alone and omit `inputs` if unknown. When available, pass the complete `files` list with kind and known `duration`, `size_mb`, `format`, `width` and `height`. Check the actual files against slot limits. File durations refer to inputs.
- For images use `image_intent` to narrow discovery (`masked_edit`, `high_resolution`, `typography`, `portrait`, `stylized` or `multiple_references`). Omit this hint from quotes and submissions. For video, prefer `default_model_id` when compatible.
- For an image style library, use `include_styles=true` and select a returned `style_id`. Check whether the model uses `image_size` or `resolution`.
- Follow [Materials](material.md) for all references, including video soundtracks. Preserve order and roles in `input_assets`. A soundtrack uses ordinary material upload. Reserve `upload_audio` for private recordings.
- Replace each resolved library mention with its `token` and put its paired `reference` in the model input slot. For a known asset without a token, set a unique `reference_key` such as `look` on the input and use `@material:[look]` in the prompt. A bare `@ActorLook1` does not bind a file. Count all selected product views against the file limits.
- For a masked edit, verify `supports_image_mask` and use `image_to_image`. Put the base first in `input_assets.image_urls`, followed by any visual references. Pass one opaque black-and-white PNG of the same dimensions in `input_assets.image_mask_url` (white edits, black preserves). Exclude the mask from the reference count and list. Omit ratio, image_size, resolution and aspect_ratio, including in parameters.
- Pass each saved upload, including an uploaded mask, as `{"url": material.url, "material_id": material.id}`. If a receipt is missing, resolve that file only. If masking is unavailable, ask before using an unmasked edit.
- Reuse a saved product, avatar, setup or generated result with its original `url`, `source_type` (product, avatar, setup or generation) and `source_id`. For generated references, read `source_results` from `get_tasks` when present, otherwise use `results`. Match the selected output by its original zero-based `output_index`. Display URLs can expire and preview cards can omit failed outputs or deduplicate URLs. Never infer the index from a filtered gallery. List chosen extra product views in `product_urls`. Do not upload saved assets again.

### Speech and voices

For `media_type="audio"`, read `speech_models`, `voice_change`, `clone_vendors` and `limits`. Filter by `model` if specified. For general preset narration prefer a compatible `default_model_id`. For separate delivery instructions, effects or timed pauses, verify options, languages, limits and voice compatibility before recommending a model. If the connection needs audio consent, ask the user to reconnect and approve audio access. Preserve the user's text and requested settings. Choose the `request` fields by goal.

| Goal | Request |
| --- | --- |
| Text to speech | Set `kind="speech"`, `model`, exact `text` and one voice. Omit `language` when `languages` is empty. Include `speed` and vendor `options` only when supported. |
| Voice change | Set `kind="voice_change"`, `recording` and one target voice compatible with `voice_change`. Put requested controls in `options.elevenlabs`. |
| Voice cloning | Set `kind="voice_clone"`, `vendor`, `name` and `recording`. Check sample limits. Pass `denoise` if requested. Use `sample_text` or `normalize_volume` only for vendors that support them. |

- **Choose one voice.** Call `get_audio_voices` with `source="presets"` and the speech model ID or `voice_change.id`. Use `query` to narrow results and share `preview_url` for auditions. Pass the preset's `id` as `preset_voice_id`. To reuse a personal voice, use `source="cloned"` and pass a `ready` voice's `id` as `cloned_voice_id`. Check its `models` for speech or its vendor against `voice_change.target_voice_vendor` for voice change.
- **Use an authorized recording.** Before uploading a sample for cloning, confirm that the user owns the voice or has the speaker's permission to clone it. Reuse the original `recording` receipt from `upload_audio` when available. Otherwise call `upload_audio` with exactly one host attachment in `file`, accessible HTTPS `source_url`, or `local_path` on local stdio. Follow the host's exposed file schema. A library material URL can be an upload source. Pass the entire private `recording` receipt, including `recording_id`, to the quote and creation tools in the same workspace. Keep source recordings and training samples private. Do not substitute a URL or a material ID. Never guess the duration. If the user only asked to upload, return the receipt and stop.

## Quote and approve

Use `get_quote` with the output `media_type`. A quote creates no task and reserves no funds.

- **Images and videos.** Pass `model`, `mode`, output settings and the same `input_assets`. Supply verified total input seconds per video slot in `video_seconds`. Never guess lengths. Quote `resolution` at the top level when supported. Put other scalar controls such as `quality`, `generate_audio` and `negative_prompt` in `parameters`. For multiple outputs include the exact `prompt`, any `project_id` and saved reference receipts.
- **Audio.** Put the complete object in `request`. Quote and create each clone individually. Speech and voice change share an active task limit. Disclose capacity warnings. Submission can wait up to 20 seconds for free slots.

Choose the quantity format that matches the request.

- **Same settings.** Pass the same top-level `count` on the quote and creation tool. Default to 1. One image task produces 1–4 images subject to model choices such as 1 or 4. For 2–6 videos or recordings, submit once for one task per output. Never round a quantity or multiply the quoted total.
- **Different settings or separate image tasks.** Quote only `media_type` and `requests` with 1–6 independent, single-output entries of that type. Omit `count` everywhere. Each image or video entry carries its own quote fields, exact prompt and references. Each audio entry is a raw `speech` or `voice_change` object without a `request` wrapper. Preserve order and intentional duplicates. Each can spend credits. Wait for any required earlier result before quoting a dependent step.

Show the workspace, inputs, settings, each estimate, total `estimated_credits`, `available_credits`, projected balance (available minus estimate) and applicable free limits. As on the website, actual charges can differ from the estimate. If the length exceeds a free limit, keep the requested length and show the paid estimate. Ask before shortening or spending credits.

Stop for a price inquiry, unavailable estimate, insufficient balance or unverified budget. Get one explicit approval for the full configuration and estimate. A price change alone requires no new quote or approval. Respect any explicit budget. Requote and confirm changes to the workspace, inputs, settings, quantity or billing choice. If a free offer expires, stop and ask before spending credits.

## Submit once

Keep the approved inputs and top-level `billing` unchanged. Use the matching tool for the selected quantity format.

| Submission | Tool and fields |
| --- | --- |
| One image task | `create_image` with a fresh UUID `request_id` per approval. Omit `confirmed`. If the tool returns an ID without submitting, use that ID on the next call. For an uncertain retry keep the same ID and identical inputs. |
| One or more identical videos | `create_video` with the quoted settings. For `count` above 1 include `confirmed=true`. |
| Standalone audio | `create_audio` with the same `request` and `confirmed=true`. Cloning also requires `voice_rights_confirmed=true` after the user confirms those rights. |
| Independent batch | `create_image_batch`, `create_video_batch` or `create_audio_batch` with the unchanged ordered `requests` and `confirmed=true`. Omit `request_id`. |

For `create_image` and `create_video`, use the creation tool's named fields at the top level and put other supported controls in `parameters`. A quoted `resolution` maps to `parameters.resolution` for images and top-level `resolution` for videos. When the image model uses `image_size`, use that named field. Save hosted references first if workspace receipts are required.

Report the actual status and keep the media type and task ID. For audio use the returned `task.id` or `voice.id`. For multiple receipts, match `items` by zero-based `index` and report counts for `submitted`, `submission_failed`, `unknown` and `not_submitted`. Keep every accepted task ID. Check history or cloned voices for uncertain acceptance. Items marked `not_submitted` never reached generation. Reconnect if authorization expired. Requote and get approval for remaining items. Never automatically resend a batch.

## Wait for new tasks

Unless the user requests submission only, wait for new image, video, speech and voice change tasks. For clones, use `get_audio_voices` with the returned voice ID.

1. Call `jobs_wait` with `media_type` and 1–8 distinct `task_ids` in request order. This read-only call opens no card. Each call waits up to 15 seconds by default (`timeout_seconds` 0–15, 0 for a snapshot).
2. Track `items` by `task_id` across groups. When `poll_after_seconds` is present, wait that long before checking only active IDs again, including `timeout`. Stop checking a group when this field is absent, even if `all_terminal` is false. Report lookup errors, `unknown` and `unavailable` separately as unresolved. Stop if the user cancels. Never resubmit to check progress.
3. Report confirmed outcomes. For text-only delivery or hosts without cards, use `get_tasks` for results. Otherwise follow the submission type.

- **Single or `count`.** Reuse the automatic card from `create_image`, `create_video` or `create_audio` even when it covers several tasks. Never open a duplicate.
- **Independent batches.** The three `create_*_batch` tools return receipts without a card. For each media type, wait until no IDs remain active across groups. If at least one task is terminal (succeeded, failed or canceled), call `show_batch_results` once with all accepted IDs in original order, including failed and unresolved tasks. The gallery keeps placeholders for unavailable IDs. Split only sets larger than 24 IDs. If every ID is unresolved, report that in text and skip the gallery. Report entries without IDs separately.

For an explicitly requested multi-stage image or video run, verify the selected output with `get_tasks`, quote the next stage with the actual references and check approval. Stop on a missing choice or approval, changed inputs, uncertain acceptance or a failed dependency.

## Results and history

For text status, history, direct links or hosts without cards, call `get_tasks` with the output `media_type`. Never create a task to check progress. For a single `task_id`, read `items[0]`. For 1–8 IDs in `task_ids`, preserve order and repeated IDs and report each `task` or lookup `error` by `index` and `task_id`. A lookup error leaves the status unknown. Use filters only for history and omit both ID fields then.

- **Single preview.** When asked to see, hear or download one result, call `show_quick_result` once with its `task_id` and `media_type` (`image`, `video` or `audio`). Audio covers speech and voice change.
- **Batch preview.** Use `show_batch_results` with 1–24 distinct submitted `task_ids` per media type in request order. Include failed tasks with IDs and report missing IDs separately. For text, group IDs in sets of up to eight.
- **Images and videos.** Use `include_attempts=true` only with one `task_id` for retry history. For history pages use `project_id`, `page` and `page_size` as needed. For display in chat use fresh `results`.
- **Speech and voice change.** For history use `kind` and `page_size` as needed and pass `next_cursor` as `cursor`. For a direct link, share `output_url` on `succeeded`. Report pending or failed states and any `failure_code`.
- **Clones.** Look up `voice.id` with `get_audio_voices`, `source="cloned"` and `voice_id`. A ready voice can be used in a separately quoted and approved task.

When the user clicks **Reference**, the host may receive `selected_result` with `status_tool`, `task_id`, `media_type` and `preview_index`. The index starts at zero in that task’s preview `urls`. It can differ from the original `output_index` when previews omit failures or duplicates. Before reuse, verify Quick or audio tasks with `get_tasks` and Studio tasks with `get_studio_generation_status` for Marketing or Recast. Match the selected preview to the original output in task order. If uncertain, ask which output to use. Follow [Materials](material.md) and workspace permissions. Never pass a temporary signed preview URL as input. The selection alone authorizes no submission or spending.

For an explicit image or video retry, verify the terminal task and use `retry_quick_task`. To render a completed preview at full resolution, use `finalize_quick_draft` with the original draft task ID. Both create a new attempt and can spend credits. Obtain separate approval and never assume the original estimate applies.
