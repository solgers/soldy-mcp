# Quick Generator

Use Quick for standalone image and video generation. Route a product advertising video to [Marketing Studio](marketing.md) even when its product image came from Quick. For a remake that preserves the original action or shots, use [Recast Studio](recast.md).

1. Read `get_quick_models` for the requested `media_type` (image or video). Match the model, mode, inputs and supported settings. Do not promise audio generation unless this connection exposes it.
2. Follow [Materials](material.md) for references. Preserve their order and roles. Reuse existing Soldy outputs.
3. Quick has no separate quote tool. For price questions, report only verified pricing and stop. Explain any unavailable estimate. Before spending credits, confirm the workspace, inputs, settings and explicit approval for this run. Respect any budget limit and stop if compliance cannot be verified.
4. Submit once with `create_image` or `create_video`. For an image, use a fresh UUID as `request_id` for each approved submission. If the tool supplies a request ID without submitting, use that ID on the next call. Retry an uncertain image submission with the same ID and identical inputs. Save hosted image references first and pass their workspace receipts when the tool requires them. Keep the returned task ID and media type. Check an uncertain video submission before retrying.
5. For text status, use `get_quick_tasks` with the task ID and media type. Add `include_attempts=true` only for retry history. For a requested preview or download, use `open_quick_result` with the same task. A new paid retry needs separate approval.
