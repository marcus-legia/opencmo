import { z } from "zod";

import { withApi } from "@/lib/api/handler";
import { requireOnboardRun } from "@/lib/cmo/onboard";
import { scanBusiness } from "@/lib/cmo/read-business";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({ site: z.string().trim().min(3).max(300) });

// Reads the website and answers with the five lines to confirm. Nothing is saved. A founder whose
// next run would be refused hears it here, before anything is read. One short model call, held by the onboarding
// bucket (20 an hour), the same one that starts the run after it.
export const POST = withApi({ body, demo: "allowed", rateLimit: { bucket: "onboarding", limit: 20, windowSeconds: 3600 } }, async ({ supabase, user, body }) => {
  await requireOnboardRun(supabase, user.id);
  return scanBusiness(body.site);
});
