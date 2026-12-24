/**
 * The Zernio client behind the publish adapter (P4 B1). Zernio API v2 since 2026-12-24 (`zernio.com/openapi-v2.json`,
 * 2.20261224, and the v1-to-v2 migration guide): profiles, connections, accounts, TikTok publishing limits, media
 * uploads and posts. We post with `publishNow` at the time the founder approved; Zernio's own scheduler and queue are
 * never used. v2 answers a post that publishes now with 202 and the post: the webhook confirms it, as before.
 *
 * Ids are the same values as in v1 (`_id` became `id`), so the ids stored before the move still work. An
 * `Idempotency-Key` belongs to one API version: a v1 request retried on v2 runs again (the migration guide).
 *
 * The key is `ZERNIO_API_KEY` and goes to Zernio only. Founder tokens stay with Zernio; we keep its ids.
 * Every call has a timeout. A call that is safe to repeat (a read, a delete, or a write with an
 * `Idempotency-Key`) gets one retry on a 5xx or a dropped connection; nothing else is retried here.
 */

import { createHash, randomUUID } from "node:crypto";

import { PLATFORM_LABEL } from "@/lib/screens/common";

import { chainFor } from "./split";
import {
  PublishDeliverableSchema,
  PublishError,
  PublishSlotSchema,
  TIKTOK_PRIVACY,
  type ConnectedAccount,
  type CreatorInfo,
  type PublishAdapter,
  type PublishDeliverable,
  type PublishPlatform,
  type PublishResult,
  type PublishSlot,
  type TikTokPrivacy,
} from "./types";

export const ZERNIO_BASE_URL = "https://api.zernio.com/v2";
const TIMEOUT_MS = 20_000;
/** v1's `publishNow` uploaded the video before answering; v2 answers 202 at once. The margin stays. */
const PUBLISH_TIMEOUT_MS = 120_000;
/** The worker refuses anything larger (`publish_media_task.MAX_BYTES`); Zernio's own cap is 5 GB. */
const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

/** Zernio names X `twitter`; every other platform keeps our id. */
const SLUG: Record<PublishPlatform, string> = { x: "twitter", threads: "threads", linkedin: "linkedin", facebook: "facebook", tiktok: "tiktok", youtube: "youtube", instagram: "instagram" };
const FROM_SLUG = new Map(Object.entries(SLUG).map(([ours, theirs]) => [theirs, ours as PublishPlatform]));

export const fromZernioSlug = (slug: string): PublishPlatform | null => FROM_SLUG.get(slug) ?? null;

type Fetch = typeof fetch;
export type ZernioOptions = { apiKey: string; baseUrl?: string; fetch?: Fetch; timeoutMs?: number };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** A platform's own words for a refusal, kept short and plain before they reach a card. */
export function platformReason(raw: unknown): string | null {
  const text = str(raw)?.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/** v2's one error body: `{ error: { code, type, message, param, details, retryable, … } }`. */
export function zernioErrorOf(body: unknown): { code: string; message: string | null; details: Json } {
  const e = obj(obj(body).error);
  return { code: (str(e.code) ?? "").toLowerCase(), message: str(e.message), details: obj(e.details) };
}

/** A v2 list: `{ data: [...], pagination: { nextCursor, hasMore } }`. */
export function zernioPage(body: unknown): { rows: Json[]; next: string | null } {
  const b = obj(body);
  const p = obj(b.pagination);
  return { rows: Array.isArray(b.data) ? b.data.map(obj) : [], next: p.hasMore === true ? str(p.nextCursor) : null };
}

/** Zernio's answer → a typed error with an English message the founder's card can show. */
export function zernioError(status: number, body: unknown, what: string): PublishError {
  const { code, message } = zernioErrorOf(body);
  if (status === 401) {
    return code === "reconnect_required"
      ? new PublishError("auth", `The account needs reconnecting before ${what}. Reconnect it in Settings.`, false)
      : new PublishError("not_configured", "Posting is not set up correctly. Nothing was sent.", false);
  }
  if (status === 402) return new PublishError("not_configured", "Posting is paused on our side. Nothing was sent.", false);
  if (status === 403) {
    if (code === "account_not_enabled_for_posting") {
      return new PublishError("not_found", "This account is no longer connected. Connect it again in Settings.", false);
    }
    return new PublishError("auth", `This account cannot be used for ${what}. Reconnect it in Settings.`, false);
  }
  if (status === 404) return new PublishError("not_found", "This account is no longer connected. Connect it again in Settings.", false);
  if (status === 409 && code === "idempotency_conflict") return new PublishError("unavailable", "The same post is still being sent. Check again in a minute.", true);
  if (status === 409 && code === "account_reconnect_required") {
    return new PublishError("auth", `The account needs reconnecting before ${what}. Reconnect it in Settings.`, false);
  }
  if (status === 409 && code === "account_parked") return new PublishError("not_found", "This account is no longer connected. Connect it again in Settings.", false);
  if (status === 409) return new PublishError("invalid", "The same post went out in the last 24 hours, so it was not sent again.", false);
  if (status === 429) return new PublishError("rate_limited", "The platform's posting limit was reached. Try a later time.", true);
  if (status === 400 || status === 422) {
    const reason = platformReason(message);
    return new PublishError("invalid", reason ? `The post was refused: ${reason}` : "The post was refused. Edit it and approve it again.", false);
  }
  return new PublishError("unavailable", "The posting service did not answer. Try again in a few minutes.", true);
}

/**
 * TikTok's commercial content disclosure as Zernio takes it: one type, and both flags when the founder disclosed both
 * (Zernio's TikTok platform data: `commercialContentType`, `isBrandOrganicPost`, `brandPartnerPromote`).
 */
function commercialContent(organic: boolean, branded: boolean): Json {
  if (organic && branded) return { commercialContentType: "brand_content", isBrandOrganicPost: true, brandPartnerPromote: true };
  if (branded) return { commercialContentType: "brand_content" };
  if (organic) return { commercialContentType: "brand_organic" };
  return { commercialContentType: "none" };
}

/** TikTok and YouTube take the founder's approved fields; the AI label goes where the platform has one. */
export function platformData(deliverable: PublishDeliverable, slot: PublishSlot): Json | undefined {
  const f = slot.fields;
  if (f.platform === "tiktok") {
    return {
      privacyLevel: f.privacy,
      allowComment: f.allowComment,
      ...(f.allowDuet !== null ? { allowDuet: f.allowDuet } : {}),
      ...(f.allowStitch !== null ? { allowStitch: f.allowStitch } : {}),
      videoMadeWithAi: f.aiGenerated,
      ...commercialContent(f.brandOrganic, f.brandContent),
      // The founder saw the content, the account and these settings on the schedule card and approved them.
      contentPreviewConfirmed: true,
      expressConsentGiven: true,
    };
  }
  if (f.platform === "youtube") {
    return { ...(deliverable.title ? { title: deliverable.title } : {}), containsSyntheticMedia: f.aiGenerated };
  }
  return undefined;
}

/**
 * The body of `POST /v2/posts` for one slot. `metadata.opencmoSlotId` comes back on every webhook. v2 refuses a field
 * it does not know (400 `unknown_field`): v1's `platformSpecificData` and top-level `tiktokSettings` are now
 * `platformOptions` on the platform's entry.
 */
export function postBody(deliverable: PublishDeliverable, slot: PublishSlot): Json {
  const media = deliverable.media.map((m) => ({ url: m.url, type: m.contentType.startsWith("video/") ? "video" : "image" }));
  // An X thread (P6 W4): Zernio chains `threadItems` as replies, item 0 the root; the top-level content is then only
  // for display and search, so the media goes on the root post, once.
  // A Threads chain written box by box (owner, 2026-12-20) goes out the same way, one box per post.
  const items = slot.platform === "x" ? deliverable.thread : slot.platform === "threads" ? deliverable.chain : undefined;
  if (items?.length) {
    return {
      content: deliverable.text,
      platforms: [{
        platform: SLUG[slot.platform],
        accountId: slot.zernioAccountId,
        platformOptions: { threadItems: items.map((content, i) => ({ content, ...(i === 0 && media.length ? { mediaItems: media } : {}) })) },
      }],
      publishNow: true,
      metadata: { opencmoSlotId: slot.id, opencmoDeliverableId: deliverable.id },
    };
  }
  // A Threads post over 500 characters goes out as a chain, and a long X post as a thread when the founder asked for
  // one: the same `threadItems`, cut by code so every approved word is posted, in order.
  const chain = deliverable.kind === "post" ? chainFor(slot.platform, deliverable.text, slot.fields.platform === "x" && slot.fields.asThread === true) : null;
  if (chain && chain.length > 1) {
    return {
      content: deliverable.text,
      platforms: [{
        platform: SLUG[slot.platform],
        accountId: slot.zernioAccountId,
        platformOptions: { threadItems: chain.map((content, i) => ({ content, ...(i === 0 && media.length ? { mediaItems: media } : {}) })) },
      }],
      publishNow: true,
      metadata: { opencmoSlotId: slot.id, opencmoDeliverableId: deliverable.id },
    };
  }
  const data = platformData(deliverable, slot);
  // A photo post on TikTok (D7) is Photo Mode: images only make it one (v2 has no `mediaType`), with the photo
  // settings in the entry's `platformOptions`; the caption is its description, as TikTok's title takes only 90
  // characters. Instagram and Threads make a carousel from the images alone.
  if (deliverable.kind === "photo_post" && slot.platform === "tiktok" && data) {
    // docs.zernio.com/platforms/tiktok/posts: "allow_duet and allow_stitch do not apply" to photos (read 2026-11-13).
    const { allowDuet: _duet, allowStitch: _stitch, ...photo } = data;
    return {
      ...(deliverable.text.trim() ? { content: deliverable.text } : {}),
      mediaItems: media,
      platforms: [{ platform: SLUG[slot.platform], accountId: slot.zernioAccountId, platformOptions: { ...photo, photoCoverIndex: 0, description: deliverable.text } }],
      publishNow: true,
      metadata: { opencmoSlotId: slot.id, opencmoDeliverableId: deliverable.id },
    };
  }
  return {
    ...(deliverable.text.trim() ? { content: deliverable.text } : {}),
    mediaItems: media,
    platforms: [{ platform: SLUG[slot.platform], accountId: slot.zernioAccountId, ...(data ? { platformOptions: data } : {}) }],
    publishNow: true,
    metadata: { opencmoSlotId: slot.id, opencmoDeliverableId: deliverable.id },
  };
}

/**
 * The post's `platforms[]` entry for our account → the adapter's result. v2 answers with the post itself (201, or
 * 202 when it publishes now); pending states wait for the webhook.
 */
export function postResult(body: unknown, slot: PublishSlot): PublishResult {
  const post = str(obj(obj(body).post).id) ? obj(obj(body).post) : obj(body);
  const postId = str(post.id);
  const platforms = Array.isArray(post.platforms) ? post.platforms.map(obj) : [];
  const target = platforms.find((p) => str(p.accountId) === slot.zernioAccountId) ?? platforms[0] ?? {};
  const status = str(target.status) ?? str(post.status) ?? "";
  if (status === "published" && postId) {
    const url = str(target.platformPostUrl) ?? str(target.publishedUrl);
    return { status: "published", externalId: str(target.platformPostId) ?? postId, url: url && url.startsWith("https://") ? url : null, error: null };
  }
  if ((status === "failed" || status === "cancelled") || !postId) {
    const reason = platformReason(obj(target.error).message ?? obj(target.platformError).message);
    return {
      status: "failed",
      externalId: null,
      url: null,
      error: {
        code: "invalid",
        message: reason ? `${PLATFORM_LABEL[slot.platform]} refused the post: ${reason}` : `${PLATFORM_LABEL[slot.platform]} refused the post.`,
        retryable: false,
      },
    };
  }
  // pending, processing, uploading, scheduled (Zernio retries a transient error itself): the webhook confirms.
  return { status: "accepted", externalId: postId, url: null, error: null };
}

export function createZernioAdapter(options: ZernioOptions): PublishAdapter {
  const base = (options.baseUrl ?? ZERNIO_BASE_URL).replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  async function call(
    method: "GET" | "POST" | "DELETE",
    path: string,
    what: string,
    init: { body?: Json; idempotencyKey?: string; timeoutMs?: number; okStatuses?: number[] } = {},
  ): Promise<{ status: number; body: unknown }> {
    const repeatable = method !== "POST" || Boolean(init.idempotencyKey);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(`${base}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            Accept: "application/json",
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
          },
          body: init.body ? JSON.stringify(init.body) : undefined,
          redirect: "error",
          signal: AbortSignal.timeout(init.timeoutMs ?? timeoutMs),
        });
      } catch {
        if (repeatable && attempt === 0) continue;
        throw new PublishError("unavailable", "The posting service did not answer. Try again in a few minutes.", true);
      }
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (res.status >= 500 && repeatable && attempt === 0) continue;
      if (res.ok || init.okStatuses?.includes(res.status)) return { status: res.status, body };
      throw zernioError(res.status, body, what);
    }
  }

  return {
    name: "zernio",

    async createProfile(userId) {
      // One profile per founder, found again by our user id: a retried connect never makes a second one.
      const externalId = `opencmo:${userId}`;
      const found = await call("GET", `/profiles?externalId=${encodeURIComponent(externalId)}`, "connecting");
      // Matched again here, not trusted to the query filter: a profile of another founder is never taken.
      const existing = zernioPage(found.body).rows.find((p) => str(p.id) && str(p.externalId) === externalId);
      if (existing) return { zernioProfileId: str(existing.id)! };
      const name = `opencmo-${createHash("sha256").update(userId).digest("hex").slice(0, 16)}`;
      const made = await call("POST", "/profiles", "connecting", { body: { name, externalId }, idempotencyKey: `profile:${userId}`, okStatuses: [409] });
      const id = made.status === 409 ? str(zernioErrorOf(made.body).details.existingProfileId) : str(obj(made.body).id);
      if (!id) throw new PublishError("unavailable", "Your posting profile could not be made. Try connecting again.", true);
      return { zernioProfileId: id };
    },

    async connectLink(zernioProfileId, platform, returnUrl) {
      // v2: a connection, with the link to send the founder to. They come back with `connectionId`.
      const { body } = await call("POST", "/connections", "connecting", {
        body: { platform: SLUG[platform], profileId: zernioProfileId, redirectUrl: returnUrl },
      });
      const url = str(obj(body).authUrl);
      if (!url || !url.startsWith("https://")) throw new PublishError("unavailable", "The connect page could not be opened. Try again.", true);
      return { url };
    },

    async connection(connectionId) {
      const { body } = await call("GET", `/connections/${encodeURIComponent(connectionId)}`, "connecting");
      return connectionState(body);
    },

    async accounts(zernioProfileId) {
      const accounts: ConnectedAccount[] = [];
      let cursor: string | null = null;
      // A founder has one account per platform: one page of 100 holds them; a few more pages at most, never a loop.
      for (let page = 0; page < 5; page++) {
        const q = new URLSearchParams({ profileId: zernioProfileId, limit: "100", ...(cursor ? { cursor } : {}) });
        const { body } = await call("GET", `/accounts?${q}`, "connecting");
        const { rows, next } = zernioPage(body);
        for (const a of rows) {
          const platform = fromZernioSlug(str(a.platform) ?? "");
          const id = str(a.id);
          if (!platform || !id || a.isActive !== true || str(a.profileId) !== zernioProfileId) continue;
          const avatar = str(a.profilePicture);
          accounts.push({
            zernioAccountId: id,
            platform,
            handle: (str(a.username) ?? str(a.displayName) ?? PLATFORM_LABEL[platform]).slice(0, 100),
            avatarUrl: avatar && avatar.startsWith("https://") ? avatar : null,
          });
        }
        if (!next) break;
        cursor = next;
      }
      return accounts;
    },

    async disconnect(zernioAccountId) {
      // v2 answers 202 with a job and keeps the account an hour in case it comes back. Already gone counts as done.
      await call("DELETE", `/accounts/${encodeURIComponent(zernioAccountId)}`, "disconnecting", {
        // Fresh per disconnect: Zernio replays a key for 24 h, and an account reconnected in its grace hour keeps its id.
        // The key only lets this call's own retry repeat safely.
        idempotencyKey: `disconnect:${zernioAccountId}:${randomUUID()}`,
        okStatuses: [404],
      });
    },

    async creatorInfo(zernioAccountId): Promise<CreatorInfo> {
      const { body } = await call("GET", `/accounts/${encodeURIComponent(zernioAccountId)}/publishing-limits?mediaType=video`, "reading TikTok's options");
      const b = obj(body);
      const creator = obj(b.creator);
      const settings = obj(obj(b.postingLimits).interactionSettings);
      const enabled = (key: string): boolean | null => {
        const s = settings[key];
        return s === null || s === undefined ? null : obj(s).enabled !== false;
      };
      const privacyLevels = (Array.isArray(b.privacyLevels) ? b.privacyLevels : [])
        .map((p) => str(obj(p).value) ?? str(p))
        .filter((v): v is TikTokPrivacy => (TIKTOK_PRIVACY as readonly (string | null)[]).includes(v));
      const avatar = str(creator.avatarUrl);
      const max = obj(b.postingLimits).maxVideoDurationSec;
      return {
        nickname: (str(creator.nickname) ?? "TikTok").slice(0, 100),
        avatarUrl: avatar && avatar.startsWith("https://") ? avatar : null,
        // v2 moved it from `creator` to the top; either is read.
        canPostMore: b.canPostMore !== false && creator.canPostMore !== false,
        privacyLevels,
        maxVideoSeconds: typeof max === "number" && max > 0 ? max : null,
        commentEnabled: enabled("allow_comment") !== false,
        duetEnabled: enabled("allow_duet"),
        stitchEnabled: enabled("allow_stitch"),
      };
    },

    async presignMedia(file) {
      if (!(file.bytes > 0 && file.bytes <= MAX_UPLOAD_BYTES)) throw new PublishError("invalid", "The video is too large to post.", false);
      const filename = file.filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-100) || "media";
      const { body } = await call("POST", "/media/uploads", "uploading the video", {
        body: { filename, contentType: file.contentType, size: file.bytes },
        // Fresh per call: Zernio replays a key for 24 h, but the upload URL dies after one. The key only lets
        // this call's own retry repeat safely.
        idempotencyKey: `presign:${randomUUID()}`,
      });
      const b = obj(body);
      const uploadUrl = str(b.uploadUrl);
      const publicUrl = str(b.url);
      const uploadId = str(b.id);
      if (!uploadUrl?.startsWith("https://") || !publicUrl?.startsWith("https://") || !uploadId || !UPLOAD_ID.test(uploadId)) {
        throw new PublishError("unavailable", "The video upload could not start. Try again in a few minutes.", true);
      }
      const expires = typeof b.expiresIn === "number" && b.expiresIn > 0 ? b.expiresIn : 3600;
      return { uploadUrl, publicUrl, expiresInSeconds: expires, uploadId };
    },

    async completeMedia(uploadId) {
      if (!UPLOAD_ID.test(uploadId)) throw new PublishError("invalid", "The upload is not valid. Retry posts it again.", true);
      try {
        await call("POST", `/media/uploads/${encodeURIComponent(uploadId)}/complete`, "uploading the video", { idempotencyKey: `complete:${uploadId}` });
      } catch (error) {
        // 404: the file is not in Zernio's storage. The upload is done again on retry.
        if (error instanceof PublishError && error.code === "not_found") {
          throw new PublishError("unavailable", "The upload did not reach the posting service. Please retry.", true);
        }
        throw error;
      }
    },

    async publish(deliverable, slot) {
      // A post the platform cannot take (no text, a title too long) is a refusal on the card, not a crash that
      // leaves the slot posting until it reads "unconfirmed".
      const parsed = { d: PublishDeliverableSchema.safeParse(deliverable), s: PublishSlotSchema.safeParse(slot) };
      if (!parsed.d.success || !parsed.s.success) {
        return { status: "failed", externalId: null, url: null, error: { code: "invalid", message: NOT_POSTABLE, retryable: false } };
      }
      const [d, s] = [parsed.d.data, parsed.s.data];
      try {
        // v2: 202 with the post while its publish job runs; the platform events say how it ended.
        const { body } = await call("POST", "/posts", "posting", { body: postBody(d, s), idempotencyKey: s.idempotencyKey, timeoutMs: PUBLISH_TIMEOUT_MS });
        return postResult(body, s);
      } catch (error) {
        if (error instanceof PublishError) return { status: "failed", externalId: null, url: null, error: error.info() };
        throw error;
      }
    },
  };
}

/** Zernio's upload ids are short tokens; anything else is never put in a path. */
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** `GET /v2/connections/{id}` → where the connect ended. Exported for the checks. */
export function connectionState(body: unknown): { profileId: string | null; platform: string | null; status: string | null; accountIds: string[] } {
  const b = obj(body);
  return {
    profileId: str(b.profileId),
    platform: str(b.platform),
    status: str(b.status),
    accountIds: (Array.isArray(b.accountIds) ? b.accountIds : []).map(str).filter((x): x is string => Boolean(x)),
  };
}

const NOT_POSTABLE = "This post is missing what the platform needs (its text or title). Edit it and approve it again.";
