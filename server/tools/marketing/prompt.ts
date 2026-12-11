import type { z } from "zod";
import type { marketingAsset } from "./inputs.js";
import type { PlannedTemplate } from "./register.js";

type Asset = z.infer<typeof marketingAsset>;

function basename(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
}

// Match the website's preset material substitution without rewriting its copy.
export function marketingTemplatePrompt(
  example: PlannedTemplate["example"],
  products: Asset[],
  presenters: Asset[],
): string {
  const replacements = new Map<string, string>();
  function slot(label: string, source: Asset[], selected: Asset[]) {
    const next = selected[0];
    const nextUrls = next
      ? [next.url, ...(next.additional_urls ?? [])].filter(
          (url): url is string => Boolean(url),
        )
      : [];
    for (const asset of source) {
      const urls = [asset.url, ...(asset.additional_urls ?? [])];
      for (const [index, url] of urls.entries()) {
        if (!url) continue;
        const key = basename(url);
        const replacementUrl = nextUrls[Math.min(index, nextUrls.length - 1)];
        if (replacementUrl === url) continue;
        const replacementKey = replacementUrl
          ? basename(replacementUrl) || next?.id
          : next?.id;
        const token = replacementKey
          ? `@material:[${label}:${replacementKey}]`
          : "";
        for (const alias of [
          url,
          key,
          `${label}:${url}`,
          `${label}:${key}`,
          ...(index === 0 ? [asset.id, label, asset.name] : []),
        ]) {
          if (alias && !replacements.has(alias)) replacements.set(alias, token);
        }
      }
    }
  }
  slot("Product", example?.products ?? [], products);
  slot("Avatar", example?.presenters ?? [], presenters);
  return (example?.shot_plan ?? "").replace(
    /@material:\[([^\]\n]+)\]/g,
    (token: string, key: string) => replacements.get(key.trim()) ?? token,
  );
}

export function replaceDraftPresenter(
  draft: {
    presenters: Asset[];
    products: Asset[];
    shot_plan: string;
    user_request: string;
  },
  next: Asset,
) {
  if (!next.url) return;
  const urls = [next.url, ...(next.additional_urls ?? [])];
  const previous = draft.presenters[0];
  const oldUrls = [previous?.url, ...(previous?.additional_urls ?? [])];
  const productKeys = new Set(
    draft.products.flatMap((asset) =>
      [
        asset.id,
        asset.name,
        asset.url,
        ...(asset.additional_urls ?? []),
      ].flatMap((value) => (value ? [value, basename(value)] : [])),
    ),
  );
  let found = false;
  const mention = (index: number) =>
    `@material:[Avatar:${basename(urls[Math.min(index, urls.length - 1)]) || next.id || urls[0]}]`;
  function rebind(text: string) {
    return text.replace(/@material:\[([^\]\n]+)\]/g, (token, raw: string) => {
      const key = raw.trim();
      const scoped = key.startsWith("Avatar:");
      const alias = scoped ? key.slice("Avatar:".length) : key;
      const index = oldUrls.findIndex(
        (url) => url && (url === alias || basename(url) === alias),
      );
      if (
        !scoped &&
        key !== "Avatar" &&
        (productKeys.has(key) ||
          (index < 0 && key !== previous?.id && key !== previous?.name))
      )
        return token;
      found = true;
      return mention(Math.max(index, 0));
    });
  }
  draft.shot_plan = rebind(draft.shot_plan);
  draft.user_request = rebind(draft.user_request);
  if (!found) draft.shot_plan += (draft.shot_plan ? " " : "") + mention(0);
  draft.presenters = [next];
}
