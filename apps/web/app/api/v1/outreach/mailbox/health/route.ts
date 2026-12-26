import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";
import { recheckDomain } from "@/lib/outreach/sending";

export const dynamic = "force-dynamic";

/** `check`: read the domain's DNS again, after the founder fixed it. `resume`: end a stop early; the founder decides. */
export const POST = withApi(
  {
    body: z.object({ action: z.enum(["check", "resume"]) }),
    rateLimit: { bucket: "accounts", limit: 30, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    if (body.action === "check") await recheckDomain(supabase, user.id);
    else await rpcOrThrow(supabase, "outreach_sending_resume", {});
    return loadRadar(supabase, user.id);
  },
);
