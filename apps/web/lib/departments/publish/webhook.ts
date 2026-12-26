/**
 * Zernio's webhook, the pure part (P4 B5): the signature and what an event means for a slot or an account.
 * The route (`app/api/webhooks/zernio/route.ts`) adds the receipt and the status RPC.
 *
 * Two kinds of webhook, the same secret (`ZERNIO_WEBHOOK_SECRET`):
 * - API v1 webhooks sign the raw body with HMAC-SHA256 (lowercase hex in `X-Zernio-Signature`) and sign no timestamp
 *   or `X-Zernio-Event-Id` header. So replays are refused by the event id inside the signed body (`id`), never by the
 *   header alone: a captured body resent under a new header id still carries its old signed id.
 * - API v2 webhooks (made with `POST /v2/webhooks`, from 2026-12-24) are Standard Webhooks: `webhook-signature` is
 *   `v1,` + base64 HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}`, keyed by the base64 bytes after
 *   `whsec_` (or the secret's own text when it is not that shape). An old timestamp is refused, and the body's `id`
 *   must be the signed `webhook-id`. v2 payloads are `{ id, type, apiVersion: 2, data: { object, ... } }`.
 * v1 webhooks keep working until the owner deletes the v1 webhook, so both are read.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { fromZernioSlug, platformReason } from "./zernio";
import type { PublishPlatform } from "./types";

/** Zernio's largest post event is a few KB; the route refuses more before hashing it. */
export const MAX_WEBHOOK_BYTES = 64 * 1024;

const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function signZernio(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyZernioSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!secret || !signature) return false;
  const given = signature.trim().toLowerCase();
  if (!HEX64.test(given)) return false;
  return timingSafeEqual(Buffer.from(signZernio(rawBody, secret), "hex"), Buffer.from(given, "hex"));
}

/** How far a v2 `webhook-timestamp` may be from now (Standard Webhooks' usual five minutes). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** The HMAC key of a v2 webhook: the bytes after `whsec_` when they are base64, else the secret's own text. */
export function standardKey(secret: string): Buffer {
  const raw = secret.startsWith("whsec_") ? secret.slice(6) : "";
  if (raw && raw.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return Buffer.from(raw, "base64");
  return Buffer.from(secret, "utf8");
}

export function signStandard(id: string, timestamp: string, rawBody: string, secret: string): string {
  return `v1,${createHmac("sha256", standardKey(secret)).update(`${id}.${timestamp}.${rawBody}`, "utf8").digest("base64")}`;
}

export type StandardHeaders = { id: string | null; timestamp: string | null; signature: string | null };

export function verifyStandardSignature(rawBody: string, h: StandardHeaders, secret: string, nowMs = Date.now()): boolean {
  if (!secret || !h.id || !h.timestamp || !h.signature) return false;
  if (h.id.length > 200 || !/^\d{1,12}$/.test(h.timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(h.timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", standardKey(secret)).update(`${h.id}.${h.timestamp}.${rawBody}`, "utf8").digest();
  // Several signatures may be sent, space separated, while a secret rotates: any one that matches is enough.
  return h.signature.split(" ").some((part) => {
    if (!part.startsWith("v1,")) return false;
    const got = Buffer.from(part.slice(3), "base64");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/** What one event changes. `ignored` events are acknowledged (200) so Zernio stops retrying them. */
export type ZernioUpdate =
  | {
      kind: "slot";
      eventId: string;
      /** `metadata.opencmoSlotId` we sent with the post. */
      slotId: string;
      /** The account Zernio posted through: the status RPC checks it is the slot's account. */
      zernioAccountId: string | null;
      platform: PublishPlatform | null;
      status: "published" | "failed";
      externalId: string | null;
      url: string | null;
      /** English, for the failed card. */
      error: string | null;
    }
  | { kind: "account"; eventId: string; zernioAccountId: string; status: "disconnected" }
  /** Cold outreach spec 06: a reply to, or a bounce of, an email a founder sent from their Gmail. */
  | {
      kind: "outreach";
      eventId: string;
      event: "reply" | "bounce";
      zernioAccountId: string;
      /** The reply's id, or the bounce report's (the event id when Zernio gives none). */
      messageId: string;
      threadId: string | null;
      /** Our email it answers or that bounced. */
      sentMessageId: string | null;
      recipient: string | null;
      bounceType: string | null;
      bounceAction: string | null;
      /** The server's enhanced status ("5.1.1"): x.7.x refuses the sender, not the address. */
      bounceStatus: string | null;
    }
  | { kind: "ignored"; eventId: string; event: string }
  /**
   * A v2 event over 10,000 characters comes with `data.object` cut to its ids (`dataTruncated`): the handler reads the
   * post, or the email's tracking, back from Zernio and parses the event again with it.
   */
  | { kind: "refetch"; eventId: string; event: string; what: "post" | "tracking"; id: string; accountId: string | null };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export class WebhookPayloadError extends Error {}

/** Parses a verified body. Throws `WebhookPayloadError` for a body that is not a Zernio event at all. */
export function parseZernioEvent(rawBody: string): ZernioUpdate {
  return parseZernioBody(readBody(rawBody));
}

export function readBody(rawBody: string): Json {
  try {
    const body = JSON.parse(rawBody);
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Json;
  } catch {
    // Not JSON at all.
  }
  throw new WebhookPayloadError("Invalid webhook payload.");
}

/** A v2 event with the object read back from Zernio in place of its cut-down copy. */
export function withObject(body: Json, object: unknown): Json {
  return { ...body, dataTruncated: false, data: { ...obj(body.data), object: obj(object) } };
}

export function parseZernioBody(body: Json): ZernioUpdate {
  if (body.apiVersion === 2 || (typeof body.type === "string" && body.data && typeof body.data === "object")) return parseV2(body);
  const eventId = str(body.id);
  const event = str(body.event);
  if (!eventId || eventId.length > 200 || !event) throw new WebhookPayloadError("Invalid webhook payload.");
  if (body.test === true) return { kind: "ignored", eventId, event };

  if (event === "post.platform.published" || event === "post.platform.failed" || event === "post.cancelled") {
    const post = obj(body.post);
    const slotId = str(obj(post.metadata).opencmoSlotId);
    // A post we did not make (made in Zernio's dashboard, or another app on the key): nothing of ours changes.
    if (!slotId || !UUID.test(slotId)) return { kind: "ignored", eventId, event };
    const platform = obj(body.platform);
    const account = obj(body.account);
    const firstTarget = Array.isArray(post.platforms) ? obj(post.platforms[0]) : {};
    const url = str(platform.publishedUrl);
    if (event === "post.platform.published") {
      // "Published" moves money and the founder's schedule: without an account the SQL check that the post is on the
      // slot's account would be skipped, so an event with none is refused, not trusted.
      const zernioAccountId = str(account.accountId) ?? str(firstTarget.accountId);
      if (!zernioAccountId) throw new WebhookPayloadError("Invalid webhook payload.");
      return {
        kind: "slot",
        eventId,
        slotId,
        zernioAccountId,
        platform: fromZernioSlug(str(platform.name) ?? str(account.platform) ?? str(firstTarget.platform) ?? ""),
        status: "published",
        externalId: str(platform.platformPostId) ?? str(post.id),
        url: url && url.startsWith("https://") && url.length <= 1000 ? url : null,
        error: null,
      };
    }
    const reason = event === "post.cancelled" ? "The post was cancelled at the posting service." : platformReason(platform.error);
    return {
      kind: "slot",
      eventId,
      slotId,
      zernioAccountId: str(account.accountId) ?? str(firstTarget.accountId),
      platform: fromZernioSlug(str(platform.name) ?? str(account.platform) ?? str(firstTarget.platform) ?? ""),
      status: "failed",
      externalId: null,
      url: null,
      error: reason && event !== "post.cancelled" ? `The platform refused the post: ${reason}` : (reason ?? "The platform refused the post."),
    };
  }

  if (event === "email.thread_replied" || event === "email.bounced") {
    const zernioAccountId = str(obj(body.account).accountId);
    const email = obj(body.email);
    const threadId = str(email.threadId);
    const sentMessageId = str(email.messageId);
    if (!zernioAccountId || (!threadId && !sentMessageId)) throw new WebhookPayloadError("Invalid webhook payload.");
    if (event === "email.thread_replied") {
      const messageId = clip(str(obj(body.reply).messageId));
      if (!messageId) throw new WebhookPayloadError("Invalid webhook payload.");
      return {
        kind: "outreach", eventId, event: "reply", zernioAccountId, messageId, threadId: clip(threadId),
        sentMessageId: clip(sentMessageId), recipient: null, bounceType: null, bounceAction: null, bounceStatus: null,
      };
    }
    const bounce = obj(body.bounce);
    const recipient = str(bounce.recipient);
    if (!recipient || recipient.length > 254) throw new WebhookPayloadError("Invalid webhook payload.");
    return {
      kind: "outreach", eventId, event: "bounce", zernioAccountId,
      messageId: clip(str(bounce.bounceMessageId)) ?? `bounce:${eventId}`.slice(0, 200),
      threadId: clip(threadId), sentMessageId: clip(sentMessageId), recipient,
      bounceType: str(bounce.type), bounceAction: str(bounce.recommendedAction), bounceStatus: clip(str(bounce.status)),
    };
  }

  if (event === "account.disconnected") {
    const zernioAccountId = str(obj(body.account).accountId);
    if (!zernioAccountId) throw new WebhookPayloadError("Invalid webhook payload.");
    return { kind: "account", eventId, zernioAccountId, status: "disconnected" };
  }

  // post.published / post.failed / post.partial repeat what the per-platform events said; the rest is not ours.
  return { kind: "ignored", eventId, event };
}

const clip = (v: string | null) => (v && v.length <= 200 ? v : null);

/** An API v2 event (`payloadVersion: 2`). The same updates as v1, read from `data.object` and the fields beside it. */
function parseV2(body: Json): ZernioUpdate {
  const eventId = str(body.id);
  const event = str(body.type);
  if (!eventId || eventId.length > 200 || !event) throw new WebhookPayloadError("Invalid webhook payload.");
  if (body.test === true) return { kind: "ignored", eventId, event };
  const data = obj(body.data);
  const object = obj(data.object);
  const truncated = body.dataTruncated === true;

  if (event === "post.platform.published" || event === "post.platform.failed" || event === "post.cancelled") {
    if (truncated) {
      const id = str(object.id);
      if (!id || id.length > 200) throw new WebhookPayloadError("Invalid webhook payload.");
      return { kind: "refetch", eventId, event, what: "post", id, accountId: null };
    }
    const slotId = str(obj(object.metadata).opencmoSlotId);
    if (!slotId || !UUID.test(slotId)) return { kind: "ignored", eventId, event };
    const legs = Array.isArray(object.platforms) ? object.platforms.map(obj) : [];
    // `legId` names the platform entry the event is about; a post of ours has one entry.
    const legId = str(data.legId);
    const leg = (legId ? legs.find((l) => str(l.id) === legId) : undefined) ?? (legs.length === 1 ? legs[0]! : {});
    const platform = fromZernioSlug(str(leg.platform) ?? "");
    if (event === "post.platform.published") {
      const zernioAccountId = str(leg.accountId);
      if (!zernioAccountId) throw new WebhookPayloadError("Invalid webhook payload.");
      const url = str(leg.platformPostUrl);
      return {
        kind: "slot",
        eventId,
        slotId,
        zernioAccountId,
        platform,
        status: "published",
        externalId: str(leg.platformPostId) ?? str(object.id),
        url: url && url.startsWith("https://") && url.length <= 1000 ? url : null,
        error: null,
      };
    }
    const reason = event === "post.cancelled" ? "The post was cancelled at the posting service." : platformReason(obj(leg.error).message ?? obj(leg.platformError).message);
    return {
      kind: "slot",
      eventId,
      slotId,
      zernioAccountId: str(leg.accountId),
      platform,
      status: "failed",
      externalId: null,
      url: null,
      error: reason && event !== "post.cancelled" ? `The platform refused the post: ${reason}` : (reason ?? "The platform refused the post."),
    };
  }

  if (event === "email.thread_replied") {
    const zernioAccountId = str(object.accountId);
    const messageId = clip(str(obj(data.reply).messageId));
    if (!zernioAccountId || !messageId) throw new WebhookPayloadError("Invalid webhook payload.");
    if (truncated) {
      const id = str(object.id);
      if (!id || id.length > 200) throw new WebhookPayloadError("Invalid webhook payload.");
      return { kind: "refetch", eventId, event, what: "tracking", id, accountId: zernioAccountId };
    }
    // `data.object` is the email's tracking: our email it answers (`messageId`) and its thread.
    const threadId = str(object.threadId);
    const sentMessageId = str(object.messageId);
    if (!threadId && !sentMessageId) throw new WebhookPayloadError("Invalid webhook payload.");
    return {
      kind: "outreach", eventId, event: "reply", zernioAccountId, messageId, threadId: clip(threadId),
      sentMessageId: clip(sentMessageId), recipient: null, bounceType: null, bounceAction: null, bounceStatus: null,
    };
  }

  if (event === "email.bounced") {
    // `data.object` is the bounce report; our email and the bounce sit beside it and are never cut.
    const zernioAccountId = str(object.accountId);
    const email = obj(data.email);
    const threadId = str(email.threadId);
    const sentMessageId = str(email.messageId);
    if (!zernioAccountId || (!threadId && !sentMessageId)) throw new WebhookPayloadError("Invalid webhook payload.");
    const bounce = obj(data.bounce);
    const recipient = str(bounce.recipient);
    if (!recipient || recipient.length > 254) throw new WebhookPayloadError("Invalid webhook payload.");
    return {
      kind: "outreach", eventId, event: "bounce", zernioAccountId,
      messageId: clip(str(bounce.bounceMessageId)) ?? `bounce:${eventId}`.slice(0, 200),
      threadId: clip(threadId), sentMessageId: clip(sentMessageId), recipient,
      bounceType: str(bounce.type), bounceAction: str(bounce.recommendedAction), bounceStatus: clip(str(bounce.status)),
    };
  }

  if (event === "account.disconnected") {
    const zernioAccountId = str(object.id);
    if (!zernioAccountId) throw new WebhookPayloadError("Invalid webhook payload.");
    return { kind: "account", eventId, zernioAccountId, status: "disconnected" };
  }

  return { kind: "ignored", eventId, event };
}
