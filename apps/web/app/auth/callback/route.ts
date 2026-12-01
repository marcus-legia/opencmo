import { NextResponse, after, type NextRequest } from "next/server";

import { safeNext } from "@/lib/auth/next";
import { FIRST_TOUCH_COOKIE, decodeFirstTouch } from "@/lib/ops/first-touch";
import { emailSender } from "@/lib/notify/email";
import { sendWelcome } from "@/lib/notify/welcome";
import { SITE_URL } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";

/**
 * Redirects with a RELATIVE `Location`.
 *
 * Why not `request.nextUrl.origin`: it does NOT read the `Host` header. Under `next start` behind a proxy, or just
 * served on `127.0.0.1`, it answers `http://localhost:<port>`. The session cookie was just written for the real host,
 * and a redirect to `localhost` is another origin: the browser sends no cookie, `/app` sees nobody and bounces back to
 * `/login`. Sign-in breaks without one line of error. A relative Location lets the browser resolve the real host.
 */
function redirectTo(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { location: path } });
}

/**
 * Where Google OAuth (PKCE) lands. Trades the `code` for a session, then goes on into the app.
 *
 * A route handler, not a Server Component: only here can the session cookie be written.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const site = searchParams.get("site");

  // The person pressed Cancel on Google's screen: Supabase sends `error` and no `code`.
  if (searchParams.get("error")) {
    return redirectTo("/login?error=cancelled");
  }
  if (!code) {
    return redirectTo("/login?error=no-code");
  }

  const supabase = await createServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return redirectTo("/login?error=expired");
  }

  // First touch (`lib/ops/first-touch.ts`): from the login page's `ft`, else this host's cookie. Kept once, for a new
  // account only (the SQL decides); a failure never blocks the sign-in.
  const touch = decodeFirstTouch(searchParams.get("ft") ?? request.cookies.get(FIRST_TOUCH_COOKIE)?.value ?? null);
  if (touch) {
    const { error: touchError } = await supabase.rpc("profile_set_first_touch", { p_touch: touch });
    if (touchError) console.error("[auth] first touch not kept", touchError.code);
  }

  // The welcome email, once, for a new account (`email_log_claim` decides). It runs after the redirect is sent, so the
  // sign-in never waits on it, and nothing it throws reaches the founder.
  const user = data.user;
  const sender = emailSender();
  if (user && sender) {
    after(async () => {
      try {
        await sendWelcome(createAdminClient(), sender, { id: user.id, email: user.email }, { appUrl: SITE_URL });
      } catch (err) {
        console.warn("[auth] welcome email not sent", err instanceof Error ? err.message : err);
      }
    });
  }

  // `next` is untrusted user input; `safeNext` keeps it on this site (security fixes plan, fix 3).
  const target = new URL(safeNext(searchParams.get("next")), "http://redirect.invalid");
  // A website typed in the hero goes to `/app`, where onboarding reads it.
  if (site) target.searchParams.set("site", site);
  return redirectTo(`${target.pathname}${target.search}`);
}
