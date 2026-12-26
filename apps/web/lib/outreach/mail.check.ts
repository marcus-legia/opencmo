/**
 * The Gmail adapter (cold outreach spec 05) against a fake Zernio: what is asked for, what is sent, what is refused.
 * Run: npx tsx lib/outreach/mail.check.ts
 */
import assert from "node:assert/strict";

import {
  fakeMail,
  fakeReplyId,
  mailAdapter,
  mailError,
  MailError,
  UNSUBSCRIBE_PAGES,
  zernioMail,
} from "./mail";

type Call = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
};
function fakeZernio(
  answers: Record<string, { status: number; body: unknown }>,
) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const cursor = u.searchParams.get("cursor");
    const key = `${init.method} ${u.pathname}${cursor ? `?cursor=${cursor}` : ""}`;
    calls.push({
      method: String(init.method),
      url,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    const a = answers[key] ?? { status: 404, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

async function main() {
  // Only the fake or a key plus the live switch: the key alone never sends.
  assert.throws(() => mailAdapter({ ZERNIO_API_KEY: "k" }), MailError);
  assert.equal(mailAdapter({ OPENCMO_MAIL_FAKE: "1" }).name, "fake");
  assert.equal(
    mailAdapter({ ZERNIO_API_KEY: "k", OPENCMO_MAIL_LIVE: "1" }).name,
    "zernio",
  );

  // Zernio API v2: objects come back as they are, lists in `data` with a cursor.
  const z = fakeZernio({
    "POST /v2/connections": {
      status: 201,
      body: {
        id: "conn-1",
        status: "awaiting_authorization",
        authUrl: "https://accounts.google.com/o/x",
      },
    },
    "GET /v2/connections/conn-1": {
      status: 200,
      body: {
        id: "conn-1",
        platform: "google",
        profileId: "prof-1",
        status: "connected",
        accountIds: ["acc-1"],
      },
    },
    "GET /v2/connections/conn-other": {
      status: 200,
      body: {
        id: "conn-other",
        platform: "google",
        profileId: "prof-other",
        status: "connected",
        accountIds: ["acc-2"],
      },
    },
    "GET /v2/connections/conn-x": {
      status: 200,
      body: {
        id: "conn-x",
        platform: "twitter",
        profileId: "prof-1",
        status: "connected",
        accountIds: ["acc-3"],
      },
    },
    "GET /v2/accounts/acc-1": {
      status: 200,
      body: {
        id: "acc-1",
        platform: "google",
        isActive: true,
        profileId: "prof-1",
        username: "Founder@Gmail.com",
      },
    },
    "GET /v2/accounts/acc-2": {
      status: 200,
      body: {
        id: "acc-2",
        platform: "google",
        isActive: true,
        profileId: "prof-other",
        username: "x@gmail.com",
      },
    },
    "GET /v2/accounts/acc-3": {
      status: 200,
      body: {
        id: "acc-3",
        platform: "twitter",
        isActive: true,
        profileId: "prof-1",
        username: "founder",
      },
    },
    "POST /v2/email/messages": {
      status: 201,
      body: { id: "msg-1", threadId: "th-1" },
    },
    "POST /v2/email/messages/msg-1/replies": {
      status: 201,
      body: { id: "msg-2", threadId: "th-1" },
    },
    "GET /v2/email/messages/in-1": {
      status: 200,
      body: {
        id: "in-1",
        threadId: "th-1",
        from: { email: "Ana@One.test", name: "Ana" },
        subject: "Re: Hi",
        text: "No thanks\n\nOn Mon, you wrote:\n> Body",
        clean: { text: "No thanks", status: "stripped" },
        headers: { "Auto-Submitted": "no" },
      },
    },
    "GET /v2/email/threads/th-1": {
      status: 200,
      body: {
        id: "th-1",
        messages: [
          { id: "msg-1", from: { email: "founder@gmail.com" } },
          { id: "in-1", from: { email: "ana@one.test", name: "Ana" } },
        ],
      },
    },
    "GET /v2/email/threads/th-none": {
      status: 200,
      body: { id: "th-none", messageIds: ["a"] },
    },
    "GET /v2/email/messages": {
      status: 200,
      body: {
        data: [
          { id: "u-1", from: { email: "Bo@Two.test" }, subject: "unsubscribe" },
        ],
        pagination: { nextCursor: "c-2", hasMore: true },
      },
    },
    "GET /v2/email/messages?cursor=c-2": {
      status: 200,
      body: {
        data: [{ id: "u-2", from: null, subject: "unsubscribe" }],
        pagination: { nextCursor: null, hasMore: false },
      },
    },
  });
  const mail = zernioMail({ apiKey: "k", fetch: z.fetch });

  const url = await mail.connectLink(
    "prof-1",
    "http://127.0.0.1:3000/api/v1/outreach/mailbox/callback",
  );
  assert.equal(url, "https://accounts.google.com/o/x");
  assert.deepEqual(
    z.calls[0]!.body,
    {
      platform: "google",
      profileId: "prof-1",
      scopes: ["email"],
      redirectUrl: "http://127.0.0.1:3000/api/v1/outreach/mailbox/callback",
    },
    "Gmail is asked for with the email area only",
  );
  assert.equal(z.calls[0]!.url, "https://api.zernio.com/v2/connections");

  // Back from Google: the connection is read at Zernio; only a connected Google one of this profile counts.
  assert.equal(await mail.connectedMailbox("prof-1", "conn-1"), "acc-1");
  assert.equal(await mail.connectedMailbox("prof-1", "conn-other"), null);
  assert.equal(await mail.connectedMailbox("prof-1", "conn-x"), null);
  assert.equal(await mail.connectedMailbox("prof-1", "../accounts"), null);

  assert.deepEqual(await mail.mailbox("prof-1", "acc-1"), {
    accountId: "acc-1",
    address: "founder@gmail.com",
  });
  assert.equal(
    await mail.mailbox("prof-1", "acc-2"),
    null,
    "a mailbox under another profile is never taken",
  );
  assert.equal(
    await mail.mailbox("prof-1", "acc-3"),
    null,
    "not a Google mailbox",
  );
  assert.equal(await mail.mailbox("prof-1", "acc-9"), null, "unknown");

  const sent = await mail.send({
    accountId: "acc-1",
    from: "founder@gmail.com",
    to: "hi@one.test",
    subject: "Hi",
    text: "Body",
    idempotencyKey: "m-1",
  });
  assert.deepEqual(sent, { id: "msg-1", threadId: "th-1" });
  const post = z.calls.at(-1)!;
  assert.equal(post.headers["Idempotency-Key"], "m-1");
  assert.deepEqual(post.body, {
    accountId: "acc-1",
    to: [{ email: "hi@one.test" }],
    subject: "Hi",
    text: "Body",
    headers: {
      "List-Unsubscribe": "<mailto:founder@gmail.com?subject=unsubscribe>",
    },
    trackReplies: true,
  });

  // Spec 06: follow-ups and answers go in the thread; only follow-ups keep the unsubscribe header.
  const replied = await mail.reply({
    accountId: "acc-1",
    from: "founder@gmail.com",
    messageId: "msg-1",
    to: "hi@one.test",
    text: "Bump",
    unsubscribe: true,
    idempotencyKey: "m-2",
  });
  assert.deepEqual(replied, { id: "msg-2", threadId: "th-1" });
  const replyCall = z.calls.at(-1)!;
  assert.equal(replyCall.headers["Idempotency-Key"], "m-2");
  assert.deepEqual(replyCall.body, {
    accountId: "acc-1",
    to: [{ email: "hi@one.test" }],
    text: "Bump",
    headers: {
      "List-Unsubscribe": "<mailto:founder@gmail.com?subject=unsubscribe>",
    },
    trackReplies: true,
  });
  await mail.reply({
    accountId: "acc-1",
    from: "founder@gmail.com",
    messageId: "msg-1",
    text: "Sure",
    unsubscribe: false,
    idempotencyKey: "m-3",
  });
  assert.equal(
    (z.calls.at(-1)!.body as { headers?: unknown }).headers,
    undefined,
    "an answer has no unsubscribe header",
  );

  const read = await mail.readMessage("acc-1", "in-1");
  assert.deepEqual(read, {
    id: "in-1",
    threadId: "th-1",
    from: "ana@one.test",
    subject: "Re: Hi",
    text: "No thanks",
    headers: { "auto-submitted": "no" },
  });
  const readUrl = new URL(z.calls.at(-1)!.url);
  assert.equal(readUrl.searchParams.get("clean"), "true");
  assert.equal(readUrl.searchParams.get("includeHeaders"), "true");
  assert.equal(readUrl.searchParams.get("accountId"), "acc-1");

  assert.deepEqual(await mail.threadSenders("acc-1", "th-1"), [
    { id: "msg-1", from: "founder@gmail.com" },
    { id: "in-1", from: "ana@one.test" },
  ]);
  assert.equal(
    await mail.threadSenders("acc-1", "th-none"),
    null,
    "no list to read: unknown, not empty",
  );
  // Unsubscribe mail, page after page by cursor (v2), until Zernio says there is no more.
  const before = z.calls.length;
  assert.deepEqual(
    await mail.findUnsubscribes("acc-1", new Date("2026-12-22T00:00:00Z")),
    {
      messages: [
        { id: "u-1", from: "bo@two.test", subject: "unsubscribe" },
        { id: "u-2", from: null, subject: "unsubscribe" },
      ],
      complete: true,
    },
  );
  assert.equal(z.calls.length - before, 2);
  const findUrl = new URL(z.calls.at(-1)!.url);
  assert.equal(findUrl.searchParams.get("subject"), "unsubscribe");
  assert.equal(findUrl.searchParams.get("after"), "2026-12-22T00:00:00.000Z");
  assert.equal(findUrl.searchParams.get("cursor"), "c-2");
  // More pages than one search reads: not complete, so the next search starts from the same time.
  const endless = fakeZernio({
    "GET /v2/email/messages": {
      status: 200,
      body: {
        data: [{ id: "u", from: null, subject: "unsubscribe" }],
        pagination: { nextCursor: "again", hasMore: true },
      },
    },
    "GET /v2/email/messages?cursor=again": {
      status: 200,
      body: {
        data: [],
        pagination: { nextCursor: "again", hasMore: true },
      },
    },
  });
  const many = await zernioMail({
    apiKey: "k",
    fetch: endless.fetch,
  }).findUnsubscribes("acc-1", new Date("2026-12-22T00:00:00Z"));
  assert.equal(many.complete, false);
  assert.equal(endless.calls.length, UNSUBSCRIBE_PAGES);

  // Letting go of a mailbox: v2 needs a key; already gone is fine.
  await mail.disconnect("acc-1");
  const firstKey = z.calls.at(-1)!.headers["Idempotency-Key"];
  assert.equal(z.calls.at(-1)!.method, "DELETE");
  assert.match(firstKey!, /^disconnect:acc-1:[0-9a-f-]{36}$/);
  await mail.disconnect("acc-1");
  assert.notEqual(
    z.calls.at(-1)!.headers["Idempotency-Key"],
    firstKey,
    "a second disconnect of the same id is never a replayed answer",
  );

  // Zernio's answers as the founder reads them.
  assert.equal(
    mailError(412, { error: { code: "account_scope_missing" } }).kind,
    "disconnected",
  );
  assert.equal(
    mailError(409, { error: { code: "account_reconnect_required" } }).kind,
    "disconnected",
  );
  assert.equal(
    mailError(401, { error: { code: "reconnect_required" } }).kind,
    "disconnected",
  );
  for (const code of ["", "unauthorized", "auth_failed"])
    assert.equal(
      mailError(401, { error: { code } }).kind,
      "not_configured",
      "our own key refused is not the founder's Gmail",
    );
  assert.equal(mailError(429, { error: { code: "rate_limited" } }).kind, "cap");
  assert.match(mailError(429, { error: { code: "rate_limited" } }).message, /in an hour/);
  assert.match(mailError(429, { error: { code: "email_send_cap_reached" } }).message, /tomorrow/);
  assert.equal(mailError(402, {}).kind, "not_configured");
  assert.equal(mailError(400, {}).kind, "invalid");
  assert.equal(mailError(502, {}).kind, "unavailable");

  // The fake: one email per key, and a way to fail on purpose.
  const fake = fakeMail();
  const one = {
    accountId: "a",
    from: "f@x.test",
    to: "t@y.test",
    subject: "Hi",
    text: "B",
    idempotencyKey: "k1",
  };
  assert.deepEqual(
    await fake.send(one),
    await fake.send({ ...one, text: "changed" }),
  );
  await assert.rejects(
    fake.send({ ...one, subject: "[fake:down]", idempotencyKey: "k2" }),
    MailError,
  );
  const back = new URL(
    await fake.connectLink("p1", "http://127.0.0.1:3000/cb"),
  );
  assert.ok(await fake.mailbox("p1", back.searchParams.get("accountId")!));
  assert.equal(await fake.connectedMailbox("p1", "conn"), null);
  // The fake's inbox reads a reply back from its own id.
  const fakeRead = await fake.readMessage(
    "a",
    fakeReplyId({ from: "Ana <ana@one.test>", text: "no", subject: "Re: Hi" }),
  );
  assert.equal(fakeRead.from, "ana@one.test");
  assert.equal(fakeRead.text, "no");
  await assert.rejects(fake.readMessage("a", "real-id"), MailError);

  console.log("outreach mail: ok");
}

void main();
