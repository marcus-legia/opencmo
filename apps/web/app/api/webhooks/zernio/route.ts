import { after, NextResponse, type NextRequest } from "next/server";

import { kickCmoQueue } from "@/lib/cmo/jobs/start";
import { handleZernioWebhook } from "@/lib/departments/publish/webhook-handle";
import { MAX_WEBHOOK_BYTES } from "@/lib/departments/publish/webhook";
import { ZERNIO_BASE_URL } from "@/lib/departments/publish/zernio";
import { emailSender } from "@/lib/notify/email";
import { vapidFromEnv } from "@/lib/notify/push";
import { sendReplyAlerts } from "@/lib/notify/reply-alert";
import { readReply } from "@/lib/outreach/inbox";
import { mailAdapter } from "@/lib/outreach/mail";
import { SITE_URL } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Zernio's post and account events (P4 B5). Open to anyone, so the body is capped before it is hashed, and nothing
 * is read or written until the signature over the raw body checks out. Replies to outreach emails (spec 06) are read
 * from Zernio after the answer, so the webhook stays inside Zernio's five seconds; a read that fails is tried again by
 * the hourly schedule.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[zernio] webhook secret is not configured");
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 500 });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ error: "Webhook payload is too large." }, { status: 413 });
  }
  const body = await request.text();
  // Chunked bodies have no content-length: measure the bytes themselves.
  if (Buffer.byteLength(body, "utf8") > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ error: "Webhook payload is too large." }, { status: 413 });
  }
  const admin = createAdminClient();
  const answer = await handleZernioWebhook(body, request.headers, secret, {
    rpc: (name, args) => admin.rpc(name, args),
    releaseReceipt: async (eventId) => {
      const { error } = await admin.from("zernio_receipts").delete().eq("event_id", eventId);
      if (error) console.error("[zernio] could not release a receipt", error.message);
    },
    refetch: (what, id, accountId) => zernioRead(what === "post" ? `/posts/${encodeURIComponent(id)}` : `/email/tracking/${encodeURIComponent(id)}?accountId=${encodeURIComponent(accountId ?? "")}`),
    readReplyLater: (row) =>
      after(async () => {
        let mail;
        try {
          mail = mailAdapter();
        } catch {
          return; // Sending is not switched on: the hourly schedule has nothing to read with either.
        }
        // The founder hears about a real reply now, not at the next morning email.
        if ((await readReply(admin, mail, row)) !== "reply") return;
        // Saving the reply queued its answer; it is written now, so it is there when the founder opens the alert.
        kickCmoQueue(undefined, 60_000);
        await sendReplyAlerts(admin, emailSender(), vapidFromEnv(), { appUrl: SITE_URL });
      }),
  });
  if (answer.status >= 400) console.warn("[zernio] webhook answered", answer.status, answer.body.error);
  return NextResponse.json(answer.body, { status: answer.status });
}

/** A v2 event's object read back from Zernio (only for events cut over 10,000 characters). */
async function zernioRead(path: string): Promise<unknown> {
  const key = process.env.ZERNIO_API_KEY?.trim();
  if (!key) throw new Error("Zernio is not configured.");
  const res = await fetch(`${ZERNIO_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(4_000),
  });
  if (!res.ok) throw new Error(`Zernio answered ${res.status}`);
  return res.json();
}
