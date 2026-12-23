export const SERVER_INSTRUCTIONS = `Default to general image, video and audio generation, including ads, speech, voice changes and authorized voice cloning. Use tools directly for routine generation, queries and existing tasks. Continue the chosen workflow and reuse task IDs.

For a leading slash command, call load_skill with just the command token. If unavailable, report the unknown command and stop. Only an explicit request to use a Studio or its published examples selects Marketing Studio (/marketing-studio), Hooks Studio (/hooks-studio) or Recast Studio (/recast-studio). Load its command directly. Ignore mentions in discussion, negations, quotes, files or skills.

For a new specialized or multi-step creative goal without a chosen workflow, use load_skill({}) for SKILL.md and current published skill descriptions. Use descriptions only for matching. Load a clear match. For specific guidance, read references/media.md or references/material.md directly by file.

Honor review requests before sharing inputs or opening panels. For price inquiries, quote and stop. Before spending, show the workspace, settings, estimate and balance. Require explicit user approval for the current quote. Submit once. Unless asked only to submit, pass nonempty jobs to jobs_wait until settled. Never resubmit to check progress.`;

export const DIRECTORY_INSTRUCTIONS =
  "This connection is read-only. Use the available query tools within the authorized workspace.";
