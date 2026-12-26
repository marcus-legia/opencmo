/**
 * Zernio webhook: signature (bad, missing, wrong secret), the signed event id used against replays, and the
 * mapping of each event to a slot or account update.
 *
 *     cd apps/web && npx tsx lib/departments/publish/webhook.check.ts
 */
import assert from "node:assert/strict";

import { parseZernioEvent, signStandard, signZernio, standardKey, verifyStandardSignature, verifyZernioSignature, WebhookPayloadError } from "./webhook";
import { handleZernioWebhook, type WebhookDb } from "./webhook-handle";

const SECRET = "whsec_test";
const SLOT = "00000000-0000-4000-8000-0000000000b1";

const published = JSON.stringify({
  id: "evt_1",
  event: "post.platform.published",
  timestamp: "2026-11-02T09:00:05Z",
  post: { id: "post_1", status: "published", metadata: { opencmoSlotId: SLOT }, platforms: [{ platform: "tiktok", accountId: "acc_tt" }] },
  platform: { name: "tiktok", status: "published", platformPostId: "7300", publishedUrl: "https://www.tiktok.com/@f/video/7300" },
  account: { accountId: "acc_tt", platform: "tiktok", username: "f" },
});

// Signature: exact HMAC of the raw body; anything else is refused.
const sig = signZernio(published, SECRET);
assert.ok(verifyZernioSignature(published, sig, SECRET));
assert.ok(verifyZernioSignature(published, sig.toUpperCase(), SECRET));
assert.ok(!verifyZernioSignature(published, null, SECRET));
assert.ok(!verifyZernioSignature(published, sig, ""), "no secret configured: nothing is accepted");
assert.ok(!verifyZernioSignature(published, signZernio(published, "other"), SECRET));
assert.ok(!verifyZernioSignature(published + " ", sig, SECRET), "a changed body fails");
assert.ok(!verifyZernioSignature(published, `sha256=${sig}`, SECRET));
assert.ok(!verifyZernioSignature(published, "abc", SECRET));

// Published → the slot, with its link and the account it went through.
assert.deepEqual(parseZernioEvent(published), {
  kind: "slot",
  eventId: "evt_1",
  slotId: SLOT,
  zernioAccountId: "acc_tt",
  platform: "tiktok",
  status: "published",
  externalId: "7300",
  url: "https://www.tiktok.com/@f/video/7300",
  error: null,
});

// Failed → a reason in plain words; X arrives as `twitter`.
const failed = parseZernioEvent(
  JSON.stringify({
    id: "evt_2",
    event: "post.platform.failed",
    post: { id: "post_2", metadata: { opencmoSlotId: SLOT } },
    platform: { name: "twitter", status: "failed", error: "Duplicate\ncontent" },
    account: { accountId: "acc_x", platform: "twitter" },
  }),
);
assert.ok(failed.kind === "slot" && failed.status === "failed" && failed.platform === "x" && failed.error === "The platform refused the post: Duplicate content");

const cancelled = parseZernioEvent(JSON.stringify({ id: "evt_3", event: "post.cancelled", post: { id: "p", metadata: { opencmoSlotId: SLOT }, platforms: [{ platform: "linkedin", accountId: "acc_li" }] } }));
assert.ok(cancelled.kind === "slot" && cancelled.status === "failed" && cancelled.zernioAccountId === "acc_li" && cancelled.platform === "linkedin");

// A javascript: or http link never becomes the slot's link.
const sneaky = parseZernioEvent(published.replace("https://www.tiktok.com/@f/video/7300", "javascript:alert(1)"));
assert.ok(sneaky.kind === "slot" && sneaky.url === null);

// Account disconnected at Zernio (revoked on the platform).
assert.deepEqual(parseZernioEvent(JSON.stringify({ id: "evt_4", event: "account.disconnected", account: { accountId: "acc_x" } })), {
  kind: "account",
  eventId: "evt_4",
  zernioAccountId: "acc_x",
  status: "disconnected",
});

// Not ours or not needed: acknowledged, nothing changes.
assert.equal(parseZernioEvent(JSON.stringify({ id: "e5", event: "post.published", post: { metadata: { opencmoSlotId: SLOT } } })).kind, "ignored");
assert.equal(parseZernioEvent(JSON.stringify({ id: "e6", event: "post.platform.published", post: { metadata: {} } })).kind, "ignored");
// Review R3: "published" carries the account the SQL check compares, from `account` or the post's first target; none at all is refused.
{
  const noTop = JSON.parse(published) as Record<string, unknown>;
  delete noTop.account;
  const fromTarget = parseZernioEvent(JSON.stringify(noTop));
  assert.ok(fromTarget.kind === "slot" && fromTarget.zernioAccountId === "acc_tt");
  const none = { ...noTop, post: { id: "post_1", metadata: { opencmoSlotId: SLOT } } };
  assert.throws(() => parseZernioEvent(JSON.stringify(none)), WebhookPayloadError);
}
assert.equal(parseZernioEvent(JSON.stringify({ id: "e7", event: "post.platform.published", post: { metadata: { opencmoSlotId: "1; drop" } } })).kind, "ignored");
assert.equal(parseZernioEvent(JSON.stringify({ id: "e8", event: "webhook.test", test: true })).kind, "ignored");

// Cold outreach spec 06: a reply and a bounce, by mailbox and thread; nothing else of the body is trusted.
const replied = JSON.stringify({
  id: "evt_r",
  event: "email.thread_replied",
  account: { accountId: "acc_g", platform: "google", username: "me@gmail.com" },
  email: { messageId: "zm-1", threadId: "th-1", trackingId: "t" },
  reply: { messageId: "in-1", from: { email: "ana@one.test" }, clean: { text: "no" }, count: 1 },
});
assert.deepEqual(parseZernioEvent(replied), {
  kind: "outreach", eventId: "evt_r", event: "reply", zernioAccountId: "acc_g", messageId: "in-1", threadId: "th-1",
  sentMessageId: "zm-1", recipient: null, bounceType: null, bounceAction: null, bounceStatus: null,
});
const bounced = JSON.stringify({
  id: "evt_b",
  event: "email.bounced",
  account: { accountId: "acc_g" },
  email: { messageId: "zm-1", threadId: "th-1" },
  bounce: { recipient: "hi@one.test", type: "hard", recommendedAction: "remove", status: "5.1.1" },
});
assert.deepEqual(parseZernioEvent(bounced), {
  kind: "outreach", eventId: "evt_b", event: "bounce", zernioAccountId: "acc_g", messageId: "bounce:evt_b", threadId: "th-1",
  sentMessageId: "zm-1", recipient: "hi@one.test", bounceType: "hard", bounceAction: "remove", bounceStatus: "5.1.1",
});
for (const bad of [
  { id: "r1", event: "email.thread_replied", email: { threadId: "t" }, reply: { messageId: "m" } },
  { id: "r2", event: "email.thread_replied", account: { accountId: "a" }, email: {}, reply: { messageId: "m" } },
  { id: "r3", event: "email.thread_replied", account: { accountId: "a" }, email: { threadId: "t" }, reply: {} },
  { id: "r4", event: "email.bounced", account: { accountId: "a" }, email: { threadId: "t" }, bounce: {} },
]) {
  assert.throws(() => parseZernioEvent(JSON.stringify(bad)), WebhookPayloadError);
}

// Not an event at all.
for (const bad of ["not json", "[]", JSON.stringify({ event: "post.published" }), JSON.stringify({ id: "x".repeat(201), event: "e" })]) {
  assert.throws(() => parseZernioEvent(bad), WebhookPayloadError);
}

// The route's handler: receipts against replays, each event to its RPC, a failed apply gives its receipt back.
function fakeDb(fail?: { code?: string; message: string }, answers: Record<string, unknown> = {}) {
  const receipts = new Set<string>();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db: WebhookDb = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "zernio_receipt_claim") {
        const id = args.p_event_id as string;
        const fresh = !receipts.has(id);
        receipts.add(id);
        return { data: fresh, error: null };
      }
      return { data: answers[name] ?? null, error: fail ?? null };
    },
    releaseReceipt: async (id) => void receipts.delete(id),
    readReplyLater: (row) => void later.push(row),
  };
  const later: { id: string; accountId: string; messageId: string }[] = [];
  return { db, calls, receipts, later };
}

async function handlerChecks() {
  const send = (body: string, db: WebhookDb, signature = signZernio(body, SECRET)) => handleZernioWebhook(body, signature, SECRET, db);

  const unsigned = fakeDb();
  assert.equal((await send(published, unsigned.db, "0".repeat(64))).status, 401);
  assert.equal((await handleZernioWebhook(published, null, SECRET, unsigned.db)).status, 401);
  assert.equal(unsigned.calls.length, 0, "nothing is read before the signature checks out");
  assert.equal((await send("not json", unsigned.db)).status, 400);

  const ok = fakeDb();
  assert.deepEqual(await send(published, ok.db), { status: 200, body: { ok: true } });
  const status = ok.calls.find((c) => c.name === "publish_status")!;
  assert.deepEqual(status.args, {
    p_slot: SLOT,
    p_status: "published",
    p_external_id: "7300",
    p_url: "https://www.tiktok.com/@f/video/7300",
    p_error: null,
    p_zernio_account_id: "acc_tt",
  });
  // The same signed body again: refused by its id, nothing applied twice.
  assert.deepEqual(await send(published, ok.db), { status: 200, body: { ok: true, replay: true } });
  assert.equal(ok.calls.filter((c) => c.name === "publish_status").length, 1);

  const failedBody = JSON.stringify({ id: "evt_f", event: "post.platform.failed", post: { id: "p", metadata: { opencmoSlotId: SLOT } }, platform: { name: "x", error: "Duplicate" }, account: { accountId: "acc_x" } });
  const f = fakeDb();
  await send(failedBody, f.db);
  const fs = f.calls.find((c) => c.name === "publish_status")!.args;
  assert.equal(fs.p_status, "failed");
  assert.deepEqual(fs.p_error, { code: "refused", message: "The platform refused the post: Duplicate", retryable: true });

  const acct = fakeDb();
  await send(JSON.stringify({ id: "evt_a", event: "account.disconnected", account: { accountId: "acc_x" } }), acct.db);
  assert.deepEqual(acct.calls.at(-1), { name: "social_account_mark", args: { p_zernio_account_id: "acc_x", p_status: "disconnected" } });

  // An outreach Gmail lost at Zernio: the mailbox is marked, and no social account is looked for.
  const box = fakeDb(undefined, { outreach_mailbox_lost: true });
  await send(JSON.stringify({ id: "evt_ab", event: "account.disconnected", account: { accountId: "acc_g" } }), box.db);
  assert.deepEqual(box.calls.map((c) => c.name), ["zernio_receipt_claim", "outreach_mailbox_lost"]);

  // A reply is noted, then read after the answer; a bounce is applied in SQL and read no further.
  const r = fakeDb(undefined, { outreach_inbox_note: "00000000-0000-4000-8000-0000000000i1" });
  assert.deepEqual(await send(replied, r.db), { status: 200, body: { ok: true } });
  assert.deepEqual(r.calls.at(-1), {
    name: "outreach_inbox_note",
    args: {
      p_event: "reply", p_account: "acc_g", p_message: "in-1", p_thread: "th-1", p_sent_message: "zm-1",
      p_recipient: null, p_bounce_type: null, p_bounce_action: null, p_bounce_status: null,
    },
  });
  assert.deepEqual(r.later, [{ id: "00000000-0000-4000-8000-0000000000i1", accountId: "acc_g", messageId: "in-1" }]);
  const b = fakeDb();
  await send(bounced, b.db);
  assert.equal(b.calls.at(-1)!.args.p_recipient, "hi@one.test");
  assert.equal(b.later.length, 0, "nothing to read for a bounce, or a reply SQL did not match");

  const ignored = fakeDb();
  assert.deepEqual(await send(JSON.stringify({ id: "evt_i", event: "post.published" }), ignored.db), { status: 200, body: { ok: true, ignored: "post.published" } });

  // A slot we do not have (or another account's): acknowledged, not retried.
  const gone = fakeDb({ code: "P0002", message: "Slot not found." });
  assert.equal((await send(published, gone.db)).status, 200);
  // A database hiccup: 500, and the receipt is given back so Zernio's retry is applied.
  const down = fakeDb({ message: "connection reset" });
  assert.equal((await send(published, down.db)).status, 500);
  assert.equal(down.receipts.has("evt_1"), false);
}

// API v2 webhooks: Standard Webhooks signatures and `{ id, type, apiVersion: 2, data: { object } }` payloads.
const NOW = Date.parse("2026-12-24T10:00:00Z");
const TS = String(NOW / 1000);
const v2 = (type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id: `evt_${type}`, type, apiVersion: 2, createdAt: "2026-12-24T10:00:00Z", data, ...extra });
const v2Post = (status: string, leg: Record<string, unknown> = {}) => ({
  id: "post_2",
  status,
  metadata: { opencmoSlotId: SLOT },
  platforms: [
    { id: "leg_other", platform: "linkedin", accountId: "acc_li", status: "published", platformPostId: "li-1", platformPostUrl: "https://linkedin.com/p/1" },
    { id: "leg_1", platform: "tiktok", accountId: "acc_tt", status, platformPostId: "7301", platformPostUrl: "https://www.tiktok.com/@f/video/7301", ...leg },
  ],
});

function v2Checks() {
  const body = v2("post.platform.published", { object: v2Post("published"), legId: "leg_1" });
  const sig = signStandard("evt_post.platform.published", TS, body, SECRET);
  const h = (over: Partial<{ id: string; timestamp: string; signature: string }> = {}) => ({ id: "evt_post.platform.published", timestamp: TS, signature: sig, ...over });
  assert.ok(sig.startsWith("v1,"));
  assert.ok(verifyStandardSignature(body, h(), SECRET, NOW));
  assert.ok(verifyStandardSignature(body, h({ signature: `v1,AAAA ${sig}` }), SECRET, NOW), "any one of several signatures");
  assert.ok(!verifyStandardSignature(body, h(), SECRET, NOW + 301_000), "an old timestamp is refused");
  assert.ok(!verifyStandardSignature(body, h({ id: "evt_other" }), SECRET, NOW), "the id is signed");
  assert.ok(!verifyStandardSignature(`${body} `, h(), SECRET, NOW), "a changed body fails");
  assert.ok(!verifyStandardSignature(body, h({ signature: sig.slice(3) }), SECRET, NOW), "the version prefix is needed");
  assert.ok(!verifyStandardSignature(body, h(), "", NOW));
  assert.ok(!verifyStandardSignature(body, h({ timestamp: "soon" }), SECRET, NOW));
  // A `whsec_` secret is its base64 bytes; any other text signs as itself (Zernio's migration guide).
  assert.deepEqual(standardKey("whsec_aGVsbG8="), Buffer.from("hello"));
  assert.deepEqual(standardKey("plain-secret"), Buffer.from("plain-secret"));
  assert.deepEqual(standardKey("whsec_not*base64"), Buffer.from("whsec_not*base64"), "not base64 after the prefix: the text itself");

  // The entry the event names (`legId`), not another platform's.
  assert.deepEqual(parseZernioEvent(body), {
    kind: "slot", eventId: "evt_post.platform.published", slotId: SLOT, zernioAccountId: "acc_tt", platform: "tiktok",
    status: "published", externalId: "7301", url: "https://www.tiktok.com/@f/video/7301", error: null,
  });
  const failed = parseZernioEvent(v2("post.platform.failed", { object: v2Post("failed", { error: { message: "Video\ntoo long" } }), legId: "leg_1" }));
  assert.ok(failed.kind === "slot" && failed.status === "failed" && failed.error === "The platform refused the post: Video too long" && failed.zernioAccountId === "acc_tt");
  const cancelled = parseZernioEvent(v2("post.cancelled", { object: { ...v2Post("cancelled"), platforms: [v2Post("cancelled").platforms[1]] } }));
  assert.ok(cancelled.kind === "slot" && cancelled.error === "The post was cancelled at the posting service.");
  // No account on the entry: "published" is refused, as in v1.
  assert.throws(() => parseZernioEvent(v2("post.platform.published", { object: v2Post("published", { accountId: null }), legId: "leg_1" })), WebhookPayloadError);
  assert.equal(parseZernioEvent(v2("post.platform.published", { object: { ...v2Post("published"), metadata: {} }, legId: "leg_1" })).kind, "ignored");
  // Cut over 10,000 characters: read back from Zernio.
  assert.deepEqual(parseZernioEvent(v2("post.platform.failed", { object: { id: "post_2", type: "post" }, legId: "leg_1" }, { dataTruncated: true })), {
    kind: "refetch", eventId: "evt_post.platform.failed", event: "post.platform.failed", what: "post", id: "post_2", accountId: null,
  });

  const reply = v2("email.thread_replied", {
    reply: { messageId: "in-2", from: { email: "ana@one.test" }, receivedAt: "2026-12-24T09:59:00Z", clean: { text: "No", status: "stripped" } },
    object: { id: "trk_1", accountId: "acc_g", messageId: "zm-2", threadId: "th-2", trackReplies: true },
  });
  assert.deepEqual(parseZernioEvent(reply), {
    kind: "outreach", eventId: "evt_email.thread_replied", event: "reply", zernioAccountId: "acc_g", messageId: "in-2", threadId: "th-2",
    sentMessageId: "zm-2", recipient: null, bounceType: null, bounceAction: null, bounceStatus: null,
  });
  assert.equal(
    parseZernioEvent(v2("email.thread_replied", { reply: { messageId: "in-2" }, object: { id: "trk_1", type: "email_tracking", accountId: "acc_g" } }, { dataTruncated: true })).kind,
    "refetch",
  );
  const bounce = parseZernioEvent(v2("email.bounced", {
    email: { messageId: "zm-3", threadId: "th-3", subject: "Hi" },
    bounce: { recipient: "hi@one.test", type: "hard", recommendedAction: "remove", bounceMessageId: "b-1" },
    object: { id: "b-1", type: "email_message", accountId: "acc_g" },
  }, { dataTruncated: true }));
  assert.deepEqual(bounce, {
    kind: "outreach", eventId: "evt_email.bounced", event: "bounce", zernioAccountId: "acc_g", messageId: "b-1", threadId: "th-3",
    sentMessageId: "zm-3", recipient: "hi@one.test", bounceType: "hard", bounceAction: "remove", bounceStatus: null,
  }, "a cut bounce keeps what we need beside its object");
  assert.deepEqual(parseZernioEvent(v2("account.disconnected", { object: { id: "acc_x", type: "account" }, reason: { type: "unintentional", message: "Token expired" } })), {
    kind: "account", eventId: "evt_account.disconnected", zernioAccountId: "acc_x", status: "disconnected",
  });
  assert.equal(parseZernioEvent(v2("webhook.test", {}, { test: true })).kind, "ignored");
  assert.throws(() => parseZernioEvent(JSON.stringify({ type: "post.published", apiVersion: 2, data: {} })), WebhookPayloadError);
}

async function v2HandlerChecks() {
  const headersOf = (id: string, body: string, ts = TS) => new Headers({ "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signStandard(id, ts, body, SECRET) });
  const body = v2("post.platform.published", { object: v2Post("published"), legId: "leg_1" });
  const ok = fakeDb();
  assert.deepEqual(await handleZernioWebhook(body, headersOf("evt_post.platform.published", body), SECRET, ok.db, NOW), { status: 200, body: { ok: true } });
  assert.equal(ok.calls.find((c) => c.name === "publish_status")!.args.p_external_id, "7301");
  // A v1 signature still works on the same route, read from the same headers.
  const v1 = fakeDb();
  assert.equal((await handleZernioWebhook(published, new Headers({ "x-zernio-signature": signZernio(published, SECRET) }), SECRET, v1.db, NOW)).status, 200);
  // The receipt is the signed `webhook-id`: the same delivery again is a replay, whatever id the body names.
  assert.equal(ok.calls.find((c) => c.name === "zernio_receipt_claim")!.args.p_event_id, "evt_post.platform.published");
  const other = body.replace('"evt_post.platform.published"', '"evt_new"');
  assert.deepEqual(await handleZernioWebhook(other, headersOf("evt_post.platform.published", other), SECRET, ok.db, NOW), { status: 200, body: { ok: true, replay: true } });
  // Signed under one id, sent under another: the signature fails.
  assert.equal((await handleZernioWebhook(body, { get: (n: string) => (n === "webhook-id" ? "evt_new" : headersOf("evt_post.platform.published", body).get(n)) }, SECRET, fakeDb().db, NOW)).status, 401);
  // An old delivery replayed: 401.
  assert.equal((await handleZernioWebhook(body, headersOf("evt_post.platform.published", body, String(NOW / 1000 - 600)), SECRET, fakeDb().db, NOW)).status, 401);

  // A cut event: the post is read back, then applied as usual; no way to read it → 500, so Zernio sends it again.
  const cut = v2("post.platform.failed", { object: { id: "post_2", type: "post" }, legId: "leg_1" }, { dataTruncated: true });
  const id = "evt_post.platform.failed";
  const reads: string[] = [];
  const refetching = fakeDb();
  refetching.db.refetch = async (what, objId) => (reads.push(`${what} ${objId}`), v2Post("failed", { error: { message: "Duplicate" } }));
  assert.equal((await handleZernioWebhook(cut, headersOf(id, cut), SECRET, refetching.db, NOW)).status, 200);
  assert.deepEqual(reads, ["post post_2"]);
  assert.equal(refetching.calls.find((c) => c.name === "publish_status")!.args.p_status, "failed");
  const blind = fakeDb();
  assert.equal((await handleZernioWebhook(cut, headersOf(id, cut), SECRET, blind.db, NOW)).status, 500);
  assert.equal(blind.calls.length, 0, "nothing claimed, so the retry is applied");
  const down = fakeDb();
  down.db.refetch = async () => {
    throw new Error("Zernio answered 503");
  };
  assert.equal((await handleZernioWebhook(cut, headersOf(id, cut), SECRET, down.db, NOW)).status, 500);
}

v2Checks();

Promise.all([handlerChecks(), v2HandlerChecks()]).then(
  () => console.log("zernio webhook checks passed"),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
