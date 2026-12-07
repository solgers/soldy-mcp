import { randomUUID } from "node:crypto";
import type { Usage } from "./usage.js";

export function captureMixpanelUsage(
  token: string,
  failed: () => void,
  send: (
    url: string,
    init: RequestInit,
  ) => Promise<Response> = globalThis.fetch,
): Usage {
  return (name, distinctId, properties) => {
    void send("https://api.mixpanel.com/track?ip=0", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([
        {
          event: name.replaceAll(".", "_"),
          properties: {
            ...properties,
            token,
            distinct_id: distinctId,
            $insert_id: randomUUID(),
            time: Math.floor(Date.now() / 1000),
          },
        },
      ]),
      signal: AbortSignal.timeout(3000),
    })
      .then(async (result) => {
        if (!result.ok || (await result.text()).trim() !== "1") failed();
      })
      .catch(failed);
  };
}
