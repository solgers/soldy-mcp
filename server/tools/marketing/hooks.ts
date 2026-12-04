import { z } from "zod";
import type { PlannedTemplate } from "./register.js";

export interface HookTemplateRow {
  id: string;
  name: string;
  description?: string;
  category?: string;
  source_type?: string;
  video_url?: string;
  poster_url?: string;
  fake_content?: string;
  content?: string;
}

export function summarizeHook(hook: HookTemplateRow) {
  return {
    hook_id: hook.id,
    name: hook.name,
    description: hook.description,
    category: hook.category,
    source: hook.source_type,
    video_url: hook.video_url,
    poster_url: hook.poster_url,
    // Match the website's public display contract; never expose system content.
    display_prompt:
      hook.fake_content?.trim() ||
      (hook.source_type === "user" ? hook.content?.trim() : "") ||
      "",
  };
}

export function acceptsHook(preset: PlannedTemplate, hookId: string) {
  return (
    preset.hook_capable &&
    (preset.hook_policy !== "allowlist" ||
      preset.hook_rules.some((rule) => rule.hook_id === hookId))
  );
}

export function hookRules(config: unknown) {
  const parsed = z
    .object({
      rules: z
        .array(
          z.object({
            hook_id: z.string().min(1),
            min_seconds: z.number().positive(),
            max_seconds: z.number().positive(),
          }),
        )
        .optional(),
    })
    .safeParse(config);
  return parsed.success ? parsed.data.rules || [] : [];
}

export function selectedDurationRange(
  preset: PlannedTemplate,
  hookId?: string,
) {
  if (!hookId) return preset.duration_range;
  if (!preset.hook_capable)
    throw Error("This template does not support an opening hook.");
  if (preset.hook_policy === "allowlist") {
    const rule = preset.hook_rules.find((item) => item.hook_id === hookId);
    if (!rule)
      throw Error("This opening hook is not allowed by the selected template.");
    return { minSeconds: rule.min_seconds, maxSeconds: rule.max_seconds };
  }
  return preset.duration_range_with_hook || preset.duration_range;
}
