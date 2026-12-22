import { z } from "zod";

const exchangeResult = z.object({
  access_token: z.string().startsWith("sdyw."),
  identity: z.object({
    sub: z.string().startsWith("user_"),
    analytics_user_id: z.string().min(1).optional(),
    oauth_agent: z.string().optional(),
    org_id: z.string().startsWith("org_"),
    client_id: z.string().min(1),
    sid: z.string().min(1),
    exp: z.number(),
    workspace: z.string().min(1),
    workspaceName: z.string(),
    read_only: z.boolean().optional(),
  }),
});

export type OAuthIdentity = z.infer<typeof exchangeResult>["identity"];

export class OAuthExchangeError extends Error {
  constructor(public status: 401 | 503) {
    super("Could not exchange the current authorization for Soldy API access");
  }
}

export function soldyOAuth(apiUrl: string, secret: string) {
  const authorization = `Basic ${Buffer.from(`soldy-mcp:${secret}`).toString("base64")}`;
  return {
    scopes: ["soldy:workspace", "offline_access"],
    async authorize(token: string, directoryResource?: string) {
      const body = new URLSearchParams({ subject_token: token });
      if (directoryResource) body.set("resource", directoryResource);
      const response = await fetch(
        new URL("/api/v1/mcp-oauth/exchange", apiUrl),
        {
          method: "POST",
          headers: {
            Authorization: authorization,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body,
          signal: AbortSignal.timeout(10000),
          redirect: "error",
        },
      );
      if (!response.ok) {
        const error = z
          .object({ error: z.string() })
          .safeParse(await response.json());
        throw new OAuthExchangeError(
          response.status === 401 &&
            error.success &&
            error.data.error === "invalid_token"
            ? 401
            : 503,
        );
      }
      const { access_token: apiToken, identity } = exchangeResult.parse(
        await response.json(),
      );
      return { identity, apiToken };
    },
  };
}
