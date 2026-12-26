/**
 * Zernio's webhook, end to end but without Next or a live database (P4 B5): signature → event → receipt → A2's
 * status RPCs. The route (`app/api/webhooks/zernio/route.ts`) gives it the service-role client; the checks give it a
 * fake (`webhook.check.ts`).
 *
 * A receipt is claimed before the event is applied, so a replay is refused even while the first delivery is still
 * running. If applying fails, the receipt is given back, so Zernio's retry of the same event is not lost.
 */

import { X_TOO_LONG, saysTooLong } from "./split";
import { WebhookPayloadError, parseZernioBody, readBody, verifyStandardSignature, verifyZernioSignature, withObject, type ZernioUpdate } from "./webhook";

/** The few calls the webhook makes, as supabase-js answers them. */
export type WebhookDb = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
  releaseReceipt(eventId: string): Promise<void>;
  /** Spec 06: a noted reply is read from Zernio after the webhook has answered (the route runs it in `after()`). */
  readReplyLater?(row: { id: string; accountId: string; messageId: string }): void;
  /** A v2 event whose object was cut (over 10,000 characters): reads the post or the email tracking from Zernio. */
  refetch?(what: "post" | "tracking", id: string, accountId: string | null): Promise<unknown>;
};

/** The request's headers (`Headers` in the route), or a v1 signature alone (older checks). */
export type WebhookSignature = string | null | { get(name: string): string | null };

export type WebhookAnswer = { status: number; body: Record<string, unknown> };

async function apply(db: WebhookDb, update: Exclude<ZernioUpdate, { kind: "ignored" | "refetch" }>): Promise<{ error: { message: string; code?: string } | null }> {
  if (update.kind === "outreach") {
    const noted = await db.rpc("outreach_inbox_note", {
      p_event: update.event,
      p_account: update.zernioAccountId,
      p_message: update.messageId,
      p_thread: update.threadId,
      p_sent_message: update.sentMessageId,
      p_recipient: update.recipient,
      p_bounce_type: update.bounceType,
      p_bounce_action: update.bounceAction,
      p_bounce_status: update.bounceStatus,
    });
    if (!noted.error && typeof noted.data === "string") {
      db.readReplyLater?.({ id: noted.data, accountId: update.zernioAccountId, messageId: update.messageId });
    }
    return noted;
  }
  if (update.kind === "account") {
    // A founder's outreach Gmail is a Zernio account too (spec 05): the card asks them to connect it again.
    const lost = await db.rpc("outreach_mailbox_lost", { p_account: update.zernioAccountId });
    if (lost.error) return lost;
    if (lost.data === true) return { error: null };
    return db.rpc("social_account_mark", { p_zernio_account_id: update.zernioAccountId, p_status: update.status });
  }
  // X refused it later, for its length: the same sentence and thread button as a refusal at posting time.
  const tooLong = update.status === "failed" && update.platform === "x" && saysTooLong(update.error ?? "");
  const failure = tooLong
    ? { code: "too_long", message: X_TOO_LONG, retryable: true }
    : { code: "refused", message: update.error ?? "The platform refused the post.", retryable: true };
  return db.rpc("publish_status", {
    p_slot: update.slotId,
    p_status: update.status,
    p_external_id: update.externalId,
    p_url: update.url,
    p_error: update.status === "failed" ? failure : null,
    p_zernio_account_id: update.zernioAccountId,
  });
}

export async function handleZernioWebhook(
  rawBody: string,
  signature: WebhookSignature,
  secret: string,
  db: WebhookDb,
  nowMs = Date.now(),
): Promise<WebhookAnswer> {
  const headers = signature && typeof signature === "object" ? signature : null;
  // A v2 webhook signs with `webhook-signature`; a v1 webhook with `X-Zernio-Signature`. Never both at once.
  const standard = headers?.get("webhook-signature") ?? null;
  const signedId = standard ? headers!.get("webhook-id") : null;
  const verified = standard
    ? verifyStandardSignature(rawBody, { id: signedId, timestamp: headers!.get("webhook-timestamp"), signature: standard }, secret, nowMs)
    : verifyZernioSignature(rawBody, headers ? headers.get("x-zernio-signature") : (signature as string | null), secret);
  if (!verified) return { status: 401, body: { error: "Invalid signature." } };
  let update: ZernioUpdate;
  try {
    const body = readBody(rawBody);
    update = parseZernioBody(body);
    // Replays are refused by the event id. Under v2 that is the signed `webhook-id` (Zernio: "the event id, the same on
    // every retry"), so a captured body resent under a new id fails the signature.
    if (standard) update = { ...update, eventId: signedId! };
    if (update.kind === "refetch") {
      if (!db.refetch) return { status: 500, body: { error: "Could not read the event." } };
      let object: unknown;
      try {
        object = await db.refetch(update.what, update.id, update.accountId);
      } catch {
        return { status: 500, body: { error: "Could not read the event." } };
      }
      update = parseZernioBody(withObject(body, object));
      if (update.kind === "refetch") return { status: 400, body: { error: "Invalid webhook payload." } };
      if (standard) update = { ...update, eventId: signedId! };
    }
  } catch (error) {
    if (error instanceof WebhookPayloadError) return { status: 400, body: { error: error.message } };
    throw error;
  }
  const claim = await db.rpc("zernio_receipt_claim", { p_event_id: update.eventId });
  if (claim.error) return { status: 500, body: { error: "Could not record the event." } };
  if (claim.data !== true) return { status: 200, body: { ok: true, replay: true } };
  if (update.kind === "ignored") return { status: 200, body: { ok: true, ignored: update.event } };

  const { error } = await apply(db, update);
  if (!error) return { status: 200, body: { ok: true } };
  // Not ours to fix by retrying: a slot we no longer have, or an account that is not the slot's. Acknowledged.
  if (error.code === "P0002" || error.code === "P0001") return { status: 200, body: { ok: true, refused: error.message } };
  await db.releaseReceipt(update.eventId);
  return { status: 500, body: { error: "Could not apply the event." } };
}
