import { NextResponse } from "next/server";

import { ApiError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { finishGmail } from "@/lib/outreach/sending";

export const dynamic = "force-dynamic";

/**
 * Zernio sends the founder back here after Google. The mailbox is kept only when Zernio lists it under this founder's
 * profile; either way the founder lands on the Email agent's Settings with `connected=gmail` or `connect_error`.
 */
export const GET = withApi(
  { rateLimit: { bucket: "accounts", limit: 30, windowSeconds: 3600 } },
  async ({ request, supabase, user }) => {
    const back = new URL(
      "/app/agents/email/settings",
      "http://opencmo.invalid",
    );
    try {
      const refused = await finishGmail(
        supabase,
        user.id,
        request.nextUrl.searchParams,
      );
      if (refused) back.searchParams.set("connect_error", refused);
      else back.searchParams.set("connected", "gmail");
    } catch (error) {
      if (!(error instanceof ApiError))
        console.error("[outreach] Gmail callback failed", error);
      back.searchParams.set(
        "connect_error",
        error instanceof ApiError
          ? error.message
          : "Gmail was not connected. Try again.",
      );
    }
    return new NextResponse(null, {
      status: 303,
      headers: { location: `${back.pathname}${back.search}` },
    });
  },
);
