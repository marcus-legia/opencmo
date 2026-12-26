import { withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";
import { disconnectGmail, gmailConnectUrl } from "@/lib/outreach/sending";

export const dynamic = "force-dynamic";

/** The browser's own origin (see `accounts/connect/route.ts`): `nextUrl.origin` says `localhost` behind 127.0.0.1. */
function requestOrigin(request: { headers: Headers; nextUrl: URL }): string {
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return request.nextUrl.origin;
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    request.nextUrl.protocol.replace(/:$/, "");
  return `${proto}://${host.split(",")[0]!.trim()}`;
}

/** Connect Gmail (cold outreach spec 05): Zernio's Google page; the founder comes back to `mailbox/callback`. */
export const POST = withApi(
  { rateLimit: { bucket: "accounts", limit: 30, windowSeconds: 3600 } },
  async ({ request, supabase, user }) => ({
    url: await gmailConnectUrl(supabase, user.id, requestOrigin(request)),
  }),
);

/** Disconnect: gone here at once, and deleted at Zernio (each mailbox is billed there). */
export const DELETE = withApi(
  { rateLimit: { bucket: "accounts", limit: 30, windowSeconds: 3600 } },
  async ({ supabase, user }) => {
    await disconnectGmail(supabase, user.id);
    return loadRadar(supabase, user.id);
  },
);
