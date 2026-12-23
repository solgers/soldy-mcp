# Media generation

Choose `media_type` by the requested output. Use it to browse `get_models` and for `get_quote` and `get_tasks`. For a script or prompt alone, return text. For an existing task, go straight to results.

| Output | `media_type` | Inputs |
| --- | --- | --- |
| Image or edit | `image` | Prompt, optional ordered images and a separate mask when supported |
| Video, including video with sound | `video` | Prompt and supported frame, image, video or audio references |
| Speech, changed voice or reusable voice | `audio` | Text and a voice, or an authorized private recording |

## Prepare the inputs

Check `get_models` for each new setup or change. Browse with just `media_type` or look up a known image, video or audio model by `model_id` alone. Read `models[]` in either case. Honor compatible named models. Otherwise use `recommended_model_id` when available and explain `recommendation_reason` with the estimate. Compare `description` and optional `purpose` against the actual controls. Check Soldy options first on follow-ups. Use defaults only for unspecified settings. If the request cannot be met, explain the relevant limits or `exclusions` and offer alternatives. Ask before changing requirements, dropping references or splitting a generation.

### Images and videos

Send known constraints together. Specify `model` or `mode` when requested. Pass output seconds as `duration`, aspect ratio as `ratio`, resolution as `resolution` and other controls in `parameters`. For images, check top-level `count` against the model's allowed values. Choose a returned model, mode and input profile together.

- Set `inputs` to the reference counts by kind. Use `{}` for text alone and omit `inputs` if unknown. When available, pass the complete `files` list with kind and known `duration`, `size_mb`, `format`, `width` and `height`. Check the actual files against slot limits. File durations refer to inputs.
- For images use `image_intent` to narrow discovery (`masked_edit`, `high_resolution`, `typography`, `portrait`, `stylized` or `multiple_references`). Omit this hint from quotes and submissions. For video, prefer `default_model_id` when compatible.
- For an image style library, use `include_styles=true` and select a returned `style_id`. Check whether the model uses `image_size` or `resolution`.
- Upload local references once before quoting. On local stdio use `upload_material(local_path, media_type)` when the file is available to the server. Reuse the returned `reference` in both `get_quote` and creation, including retries. Never send filesystem paths in `params`.
- Follow [Materials](material.md) for all references, including video soundtracks. For images and video, preserve order in `params.medias` with `{role, value}` entries. Use `image`, `video` or `audio` for ordinary references. Use `mode: "references"` for text, ordinary references or exact frames in video generation. For exact frames use only a combination listed in `frame_inputs` by `get_models` (`start_image` alone or paired with `end_image`). Respect the corresponding operation limits. Never replace an exact frame with a regular reference. Use `video_edit` or `video_extend` for source edits or extensions. A soundtrack uses ordinary material upload. Reserve `upload_audio` for private recordings.
- Replace each resolved library mention with its `token` and put its paired `reference` in the model input slot. For a known asset without a token, set a unique `reference_key` such as `look` on the input and use `@material:[look]` in the prompt. A bare `@ActorLook1` does not bind a file. Count all selected product views against the file limits.
- For a masked edit, verify `supports_image_mask` and use `image_to_image`. Put the base first in `params.input_assets.image_urls`, followed by any visual references. Pass one opaque black-and-white PNG of the same dimensions in `params.input_assets.image_mask_url` (white edits, black preserves). Exclude the mask from the reference count and list. Omit ratio, image_size, resolution and aspect_ratio. Do not combine `input_assets` with `medias`.
- Pass each saved upload, including an uploaded mask, as `{"url": material.url, "material_id": material.id}`. If a receipt is missing, resolve that file only. If masking is unavailable, ask before using an unmasked edit.
- Reuse a saved product, avatar, setup or generated result with its original `url`, `source_type` (product, avatar, setup or generation) and `source_id`. For generated references, read `source_results` from `get_tasks` when present, otherwise use `results`. Match the selected output by its original zero-based `output_index`. Display URLs can expire and preview cards can omit failed outputs or deduplicate URLs. Never infer the index from a filtered gallery. List chosen extra product views in `product_urls`. Do not upload saved assets again.

### Speech and voices

For audio, select a `models[]` entry by `kind` (`speech` or `voice_change`). Check `clone_vendors` for training options and `limits` for workspace limits. For general preset narration prefer a compatible `default_model_id`. For separate delivery instructions, effects or timed pauses, verify options, languages, limits and voice compatibility before recommending a model. If the connection needs audio consent, ask the user to reconnect and approve audio access. Preserve the user's text and requested settings. Choose the `params` fields by goal.

| Goal | Request |
| --- | --- |
| Text to speech | Set `model`, the exact script as `prompt`, and one voice. Speech is the default. Omit `language` when `languages` is empty. Include `speed` and vendor `options` only when supported. |
| Voice change | Set `kind="voice_change"`, `recording` and one target voice compatible with the selected change model. Put requested controls in `options.elevenlabs`. |
| Voice cloning | Set `kind="voice_clone"`, `vendor`, `name` and `recording`. Check sample limits. Pass `denoise` if requested. Use `sample_text` or `normalize_volume` only for vendors that support them. |

- **Choose one voice.** Call `get_audio_voices` with `source="presets"` and the selected speech or voice change model ID. Use `query` to narrow results and share `preview_url` for auditions. Copy the exact `voice_id` and `voice_type` pair into params. A preset uses `preset`. For `element`, use only a ready Soldy voice from `source="cloned"`. Check its `models` for speech or its vendor against the selected model’s `target_voice_vendor` for voice change.
- **Use an authorized recording.** Before uploading a sample for cloning, confirm that the user owns the voice or has the speaker's permission to clone it. Reuse the original `recording` receipt from `upload_audio` when available. Otherwise call `upload_audio` with exactly one host attachment in `file`, accessible HTTPS `source_url`, or `local_path` on local stdio. Follow the host's exposed file schema. A library material URL can be an upload source. Pass the entire private `recording` receipt, including `recording_id`, to the quote and creation tools in the same workspace. Keep source recordings and training samples private. Do not substitute a URL or a material ID. Never guess the duration. If the user only asked to upload, return the receipt and stop.

## Quote and approve

Use `get_quote` with the output `media_type`. A quote creates no task and reserves no funds.

- **Images and videos.** Put the complete request in `params`. Include the model, mode if needed, prompt, project if used, references and supported controls such as `aspect_ratio`, `resolution`, `quality` or `generate_audio` directly inside it. Supply verified total input seconds per video slot in `params.video_seconds`. Never guess lengths.
- **Audio.** Put the complete object in `params`. Quote and create each clone individually. Speech and voice change share an active task limit. Disclose capacity warnings. Submission can wait up to 20 seconds for free slots.

Choose the quantity format that matches the request.

- **Same settings.** Use the same `params.count` for images, videos or speech and voice change on both tools. Default to 1. One image task produces 1–4 images subject to model choices such as 1 or 4. For 2–6 videos or recordings, submit once for one task per output. Never round a quantity or multiply the quoted total.
- **Different settings or separate image tasks.** Quote only `media_type` and `requests` with 1–6 independent, single-output entries of that type. Omit `count` everywhere. Each entry must be `{index, params}` with a unique nonnegative integer index, exact prompt and references. Use the same audio params as a single request. Preserve order and intentional duplicates. Each can spend credits. Wait for any required earlier result before quoting a dependent step.

Show the workspace, inputs, settings, each estimate, total `estimated_credits`, `available_credits`, projected balance (available minus estimate) and applicable free limits. As on the website, actual charges can differ from the estimate. If the length exceeds a free limit, keep the requested length and show the paid estimate. Ask before shortening or spending credits.

Stop for a price inquiry, unavailable estimate, insufficient balance or unverified budget. Get one explicit approval for the full configuration and estimate. A price change alone requires no new quote or approval. Respect any explicit budget. Requote and confirm changes to the workspace, inputs, settings, quantity or billing choice. If a free offer expires, stop and ask before spending credits.

## Submit once

Keep the approved inputs and top-level `billing` unchanged. Use the matching tool for the selected quantity format.

| Submission | Tool and fields |
| --- | --- |
| One image task | `create_image` with a fresh UUID `request_id` per approval. Omit `confirmed`. If the tool returns an ID without submitting, use that ID on the next call. For an uncertain retry keep the same ID and identical inputs. |
| One or more identical videos | `create_video` with the quoted `params`. For `params.count` above 1 include `confirmed=true`. |
| Standalone audio | `create_audio` with the same `params` and `confirmed=true`. Cloning also requires `voice_rights_confirmed=true` after the user confirms those rights. |
| Independent batch | `create_image_batch`, `create_video_batch` or `create_audio_batch` with the unchanged ordered `requests` and `confirmed=true`. Omit `request_id`. |

For `create_image` and `create_video`, reuse the quoted `params` unchanged. Keep billing, confirmation and retry IDs outside it. Save hosted references first if workspace receipts are required.

Report the actual status and keep the media type and `job_id`. For a voice clone, keep `voice.id`. For multiple receipts, match `items` by the returned `index` and report counts for `submitted`, `submission_failed`, `unknown` and `not_submitted`. Keep every accepted job ID. Check history or cloned voices for uncertain acceptance. Items marked `not_submitted` never reached generation. Reconnect if authorization expired. Requote and get approval for remaining items. Never automatically resend a batch.

## Wait for new tasks

Unless the user requests submission only, wait for new image, video, speech and voice change tasks. For clones, use `get_audio_voices` with the returned voice ID.

1. Call `jobs_wait` with 1–8 distinct jobs, e.g. `{"jobs":[{"index":0,"job_id":"imgtask_example"}]}`. Pass the returned `jobs` array directly. Skip empty arrays. Keep the original batch `index` (0 for a single job). When combining batches, offset indices by prior request counts so each is unique. A group may mix media types. This read-only call opens no card. Set `timeout_seconds` to 0 for a snapshot or 1–15 to wait (default 15).
2. Track returned `jobs` by `job_id` and preserve indices. Until `all_terminal` is true, wait `poll_after_seconds` and recheck only active jobs. Retry `lookup_failed` only if `retryable` is true. Report permanent lookup failures separately. A `completed` job may include its first `result_url`. Stop if the user cancels. Never resubmit to check progress.
3. Report confirmed outcomes. For text-only delivery or hosts without cards, use `get_tasks` for results. Otherwise follow the submission type.

- **Single or `count`.** Reuse the automatic card from `create_image`, `create_video` or `create_audio` even when it covers several tasks. Never open a duplicate.
- **Independent batches.** The three `create_*_batch` tools return receipts without a card. Wait until no jobs remain active across groups. If at least one task is terminal (completed, failed or canceled), call `show_generation_by_ids` once with the original `jobs` pairs across media types, including failed and unresolved tasks. Send only `index` and `job_id` per job, without wait status fields. The gallery keeps placeholders for unavailable IDs. Split only sets larger than 24 IDs. If every ID is unresolved, report that in text and skip the gallery. Report entries without IDs separately.

For an explicitly requested multi-stage image or video run, verify the selected output with `get_tasks`, quote the next stage with the actual references and check approval. Stop on a missing choice or approval, changed inputs, uncertain acceptance or a failed dependency.

## Results and history

For text status, history, direct links or hosts without cards, call `get_tasks` with the output `media_type`. Never create a task to check progress. For a single `job_id`, read `items[0]`. For 1–8 IDs in `job_ids`, preserve order and repeated IDs and report each `task` or lookup `error` by `index` and `job_id`. A lookup error leaves the status unknown. Use filters only for history and omit both ID fields then.

- **Single preview.** When asked to see, hear or download one result, call `show_quick_result` once with its `job_id` and `media_type` (`image`, `video` or `audio`). Audio covers speech and voice change.
- **Batch preview.** Use `show_generation_by_ids` with 1–24 distinct `jobs` as in `jobs_wait`. One gallery can mix media types. Jobs are sorted by unique index, 12 per page. Match returned `items` by `id` when `all_found` is false. Include failed tasks with IDs and report missing IDs separately. For text, group IDs in sets of up to eight.
- **Images and videos.** Use `include_attempts=true` only with one `job_id` for retry history. For history pages use `project_id`, `page` and `page_size` as needed. For display in chat use fresh `results`.
- **Speech and voice change.** For history use `kind` and `page_size` as needed and pass `next_cursor` as `cursor`. For a direct link, share `output_url` on `succeeded`. Report pending or failed states and any `failure_code`.
- **Clones.** Look up `voice.id` with `get_audio_voices`, `source="cloned"` and `voice_id`. A ready voice can be used in a separately quoted and approved task.

When the user clicks **Reference**, the host may receive `selected_result` with `status_tool`, `job_id`, `media_type` and `preview_index`. The index starts at zero in that task’s preview `urls`. It can differ from the original `output_index` when previews omit failures or duplicates. Before reuse, verify Quick or audio tasks with `get_tasks` and Studio tasks with `get_studio_generation_status` for Marketing or Recast. Match the selected preview to the original output in task order. If uncertain, ask which output to use. Follow [Materials](material.md) and workspace permissions. Never pass a temporary signed preview URL as input. The selection alone authorizes no submission or spending.

For an explicit image or video retry, verify the terminal task and use `retry_quick_task`. To render a completed preview at full resolution, use `finalize_quick_draft` with the original draft task ID. Both create a new attempt and can spend credits. Obtain separate approval and never assume the original estimate applies.
