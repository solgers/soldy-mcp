import { z } from "zod";
export const recordID = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
export const requestKey = z.string().min(1).max(128);
export const output = (
  value: unknown,
): { content: { type: "text"; text: string }[] } => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
export function api() {
  const base = new URL(process.env.SOLDY_API_URL || "https://api.soldy.ai");
  if (
    base.username ||
    base.password ||
    (base.protocol !== "https:" &&
      !(
        base.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
      ))
  )
    throw new Error("Invalid API origin");
  return async (path: string, body?: unknown, key?: string) => {
    const personalKey = process.env.SOLDY_API_KEY;
    if (!personalKey) throw new Error("Set SOLDY_API_KEY");
    const headers = new Headers({
      "Content-Type": "application/json",
      "X-API-Key": personalKey,
    });
    if (key) headers.set("Idempotency-Key", key);
    const response = await fetch(
      new URL(`/api/v1/public/recast/${path}`, base.origin),
      {
        headers,
        redirect: "error",
        method: body === undefined ? "GET" : "POST",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      },
    );
    if (!response.ok) throw new Error(`Soldy HTTP ${response.status}`);
    const envelope = z
      .object({
        code: z.number(),
        msg: z.string().optional(),
        data: z.unknown().optional(),
        page: z.unknown().optional(),
      })
      .parse(await response.json());
    if (envelope.code !== 0)
      throw new Error(envelope.msg || "Soldy request failed");
    if (!("data" in envelope))
      throw new Error("Soldy success response is missing data");
    return envelope;
  };
}
