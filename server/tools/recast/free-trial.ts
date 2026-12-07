import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";

const statusSchema = z.object({
  state: z.enum(["none", "available", "reserved", "used", "expired"]),
  remaining: z.number().int().nonnegative(),
  processing: z.boolean(),
  expires_at: z.iso.datetime({ offset: true }).nullish(),
});

// Read the signed-in user's existing entitlement. Only the website grants it.
export async function readRecastTrial(client: SoldyAPIClient) {
  try {
    const reply = await client.get("/public/recast/free-trial");
    const status = statusSchema.safeParse(reply.data);
    if (reply.code !== 0 || !status.success) return undefined;
    const { state, remaining, processing, expires_at } = status.data;
    const available =
      state === "available" &&
      remaining > 0 &&
      !processing &&
      (!expires_at || Date.parse(expires_at) > Date.now());
    return { available, remaining: available ? remaining : 0 };
  } catch {
    // A missing status must never authorize a free submission.
    return undefined;
  }
}

export const trialUnavailable =
  "Free generation is unavailable. No generation was submitted. Request a paid estimate to continue with credits.";
