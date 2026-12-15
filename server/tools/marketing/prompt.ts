import type { z } from "zod";
import type { marketingAsset, marketingReplacements } from "./inputs.js";
import type { PlannedTemplate } from "./register.js";

type Asset = z.infer<typeof marketingAsset>;

function basename(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
}

type PromptInput = z.infer<typeof marketingReplacements> & {
  products?: Asset[];
  presenters?: Asset[];
  shot_plan?: string;
  user_request: string;
};

function views(asset?: Asset) {
  const urls = asset?.url ? [asset.url, ...(asset.additional_urls ?? [])] : [];
  const aliases = new Map<string, number>();
  for (const [index, url] of urls.entries()) {
    aliases.set(url, index);
    const key = basename(url);
    if (key && !aliases.has(key)) aliases.set(key, index);
  }
  if (asset?.id) aliases.set(asset.id, 0);
  if (asset?.name) aliases.set(asset.name, 0);
  return { urls, aliases };
}

// Resolve both roles against the original text in one pass. A previous draft
// supplies aliases for an explicit edit; older clients only send the new slots.
export function bindMarketingPrompt(
  draft: PromptInput,
  example?: PlannedTemplate["example"],
) {
  function slot(
    label: string,
    key: "products" | "presenters",
    replacement?: Asset,
  ) {
    const sample = example?.[key] ?? [];
    const previous = draft[key] ?? sample;
    const assets = replacement ? [replacement] : previous;
    const selected = assets[0];
    const current = views(selected);
    const source = views(sample[0]).aliases;
    if (replacement && previous !== sample) {
      for (const [alias, index] of views(previous[0]).aliases) {
        source.set(alias, index);
      }
    }
    return {
      label,
      assets,
      current,
      source,
      replacement,
      mentioned: false,
      mention(index: number) {
        const url = current.urls[Math.min(index, current.urls.length - 1)];
        const ref = (url && basename(url)) || selected?.id || url;
        return ref ? `@material:[${label}:${ref}]` : "";
      },
    };
  }
  const product = slot("Product", "products", draft.replacement_product);
  const avatar = slot("Avatar", "presenters", draft.replacement_presenter);
  const slots = [product, avatar];
  function rebind(text: string) {
    return text.replace(/@material:\[([^\]\n]+)\]/g, (token, raw: string) => {
      const key = raw.trim();
      const scoped = slots.find((s) => key.startsWith(`${s.label}:`));
      const alias = scoped ? key.slice(scoped.label.length + 1) : key;
      const target =
        scoped ??
        slots.find((s) => s.label === alias) ??
        slots.find((s) => s.current.aliases.has(alias)) ??
        slots.find((s) => s.source.has(alias));
      if (!target) return token;
      target.mentioned = true;
      const active = target.current.aliases.get(alias);
      // Legacy templates can use unscoped names. Preserve valid ones verbatim.
      if (!scoped && active !== undefined && !target.replacement) return token;
      return target.mention(active ?? target.source.get(alias) ?? 0);
    });
  }
  let shot_plan = rebind(draft.shot_plan ?? example?.shot_plan ?? "");
  const user_request = rebind(draft.user_request);
  for (const target of slots) {
    if (target.replacement && !target.mentioned)
      shot_plan += (shot_plan ? " " : "") + target.mention(0);
  }
  return {
    products: product.assets,
    presenters: avatar.assets,
    shot_plan,
    user_request,
  };
}
