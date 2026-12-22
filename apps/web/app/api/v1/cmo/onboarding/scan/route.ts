import { z } from "zod";

import { withApi } from "@/lib/api/handler";
import { scanBusiness } from "@/lib/cmo/read-business";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({ site: z.string().trim().min(3).max(300) });

// Reads the website and answers with the five lines to confirm. Nothing is saved. One short model call, held by the
// onboarding bucket (20 an hour), the same one that starts the run after it.
export const POST = withApi({ body, rateLimit: { bucket: "onboarding", limit: 20, windowSeconds: 3600 } }, async ({ body }) => scanBusiness(body.site));
