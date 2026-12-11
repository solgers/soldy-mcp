---
name: soldy
description: Use Soldy to answer capability questions, generate images and videos, make product ads, remake reference videos, choose ad openings, browse templates and assets, edit or reopen Studio settings, and check generation tasks.
---

# Soldy creation

Load only the references needed for the current goal with `load_skill` unless already available. Use the exposed tools in the authorized organization and workspace. A workspace-bound connection requires reauthorization to switch workspaces.

## Identify the goal

Use the conversation to understand what the user wants to do with their assets. The same product photo can start a new ad or replace an item in a reference clip. Recognize the intent in the user's language and reply in that language.

| User goal | Workflow |
| --- | --- |
| Generate a standalone image or video, inspect Quick models or revisit a Quick task | [Quick Generator](references/quick.md) |
| Find a way to show a product, film a try-on or unboxing, or create a new ad | [Marketing Studio](references/marketing.md) |
| Preserve a reference clip's shots, action or timing while changing a person, product or scene | [Recast Studio](references/recast.md) |
| Find or change a published opening for an ad | [Hooks](references/hooks.md). Carry the selected Hook into Marketing for the full ad. |

“Use my product in this clip,” “replace the person with her,” and “make a Genjutsu-style remake” can all express the same Recast intent. If the user explicitly requests another provider's tool or model, explain whether the connection supports it before changing providers.

For a product ad, open Marketing Studio with the selected product image from Quick, the library or chat. Reuse a saved product, or upload the product photos and call create_product once for that product. Pass its returned reference in the Product slot. Browsing templates or uploading media alone does not create a product.

## User materials

Read [Materials](references/material.md) before uploading or binding attachments, local files, existing assets or previous outputs. Follow its source selection and recovery rules for every workflow. For a Marketing presenter change, reuse a selected Avatar or call `create_avatar` on the supplied new portrait before editing the draft. Recast accepts general replacement media. For an upload-only request, return the receipt and stop. If the user only supplied attachments, ask their goal.

## Choose the interaction

- **Questions and ideas.** Answer capability questions in chat. For a remake, explain what can be kept or replaced. For an undecided user, suggest one or two directions based on their assets. Ask one clarifying question only if the answer affects the choice. Keep requests for copy or advice in chat. When the user asks how to film a product and there is a clear best-fit template, explain the recommendation and prefill its creation panel.
- **Browsing and editing.** When the user wants to browse, choose or reopen presets, open the current Studio's picker once. Use `open_marketing_presets`, `open_recast_showcases` or `open_hook_presets`. To edit, reopen the creation panel with the latest configuration or the version the user named. Apply only the requested changes and their dependencies. Reuse the selected template, assets and settings. An edit inside a card updates that card. A state notification does not call for another card.
- **Submission receipt.** After an approved submission in chat, report what the actual receipts say and end the turn. Acceptance alone does not mean completion. Do not automatically open a result card, poll, or submit again. For Quick tasks, follow the Quick reference.
- **Studio progress.** When the user asks about an existing Marketing or Recast task (e.g. “看下刚刚的任务进度”, “生成好了吗”, or “看看刚刚的任务”), open `open_marketing_result` or `open_recast_result` once with the existing task ID. The result card tracks progress even while pending. Use `get_studio_generation_status` once instead when the user explicitly wants text only (e.g. “只告诉我状态”), or when the host cannot display a result card. Never resubmit to check progress. Continue monitoring only when the user explicitly asks to wait. Keep any requested follow-up work pending until the outputs it needs are available.
- **Preview and download.** When the user asks to see or download a result, or the creation card requests a result view after a Generate click, open the existing Studio result card once per selected task. It tracks progress and offers the finished video for download. If cards are unavailable, use actual previews or result links in chat. Do not create substitute HTML pages.

## Generation rules

1. Honor the requested variant, version and asset roles. Use real IDs and accessible references. An attachment is bound only after the Studio can read it.
2. Bring the original clip, product, presenter, Hook, requirements and explicit settings into the editable configuration as applicable. Use supported defaults for the rest. Show what is already present and ask only for missing required inputs. Verify any requested model or format. Ask before substituting another workflow for one the user explicitly requested. Reusing an image from an earlier task does not require permission to start the newly requested workflow.
3. Prefilling and editing update the component and conversation state. They do not save a project to the website. If the client cannot render a panel, present the same editable configuration and available previews in chat.
4. A price inquiry only requests an estimate for the current configuration. State the cost and applicable limits, then stop. A prior approval for a different task does not carry over. For Quick, follow its direct submission rules. For paid Studio submission, show the workspace, key settings and actual credit quote. Obtain approval for that configuration. Requote and confirm if the configuration, workspace or displayed estimate changes. If the cost cannot be verified or the user declines, leave the configuration unsubmitted.
5. Submit once per approval. Reuse a task already submitted from a card. After a timeout, check the original request or task before any retry. Stop if acceptance is uncertain. A request for another render needs its own quote and approval.
