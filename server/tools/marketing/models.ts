import { z } from "zod";
import type { SoldyAPIClient } from "../../api/client.js";

const options = z
  .array(
    z.object({
      id: z.string().min(1),
      value: z.string().min(1),
      name: z.string().min(1),
      resolutions: z.array(z.string().min(1)).min(1),
    }),
  )
  .min(1);

export async function readMarketingModels(client: SoldyAPIClient) {
  const response = await client.get("/public/marketing/models");
  if (response.code !== 0)
    throw new Error(response.msg || "Marketing models unavailable.");
  return options.parse(response.data);
}
