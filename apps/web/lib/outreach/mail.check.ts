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
    const key = `${init.method} ${u.pathname}`;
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

  const z = fakeZernio({
    "GET /api/v1/connect/google": {
      status: 200,
      body: { authUrl: "https://accounts.google.com/o/x" },
    },
    "GET /api/v1/accounts": {
      status: 200,
      body: {
        accounts: [
          {
            _id: "acc-1",
            platform: "google",
            isActive: true,
            profileId: { _id: "prof-1" },
            username: "Founder@Gmail.com",
          },
          {
            _id: "acc-2",
            platform: "google",
            isActive: true,
            profileId: "prof-other",
            username: "x@gmail.com",
          },
          {
            _id: "acc-3",
            platform: "twitter",
            isActive: true,
            profileId: "prof-1",
            username: "founder",
          },
        ],
      },
    },
    "POST /api/v1/email/messages": {
      status: 200,
      body: { data: { id: "msg-1", threadId: "th-1" } },
    },
    "POST /api/v1/email/messages/msg-1/reply": {
      status: 201,
      body: { data: { id: "msg-2", threadId: "th-1" } },
    },
    "GET /api/v1/email/messages/in-1": {
      status: 200,
      body: {
        data: {
          id: "in-1",
          threadId: "th-1",
          from: { email: "Ana@One.test", name: "Ana" },
          subject: "Re: Hi",
          text: "No thanks\n\nOn Mon, you wrote:\n> Body",
          clean: { text: "No thanks", status: "stripped" },
          headers: { "Auto-Submitted": "no" },
        },
      },
    },
    "GET /api/v1/email/threads/th-1": {
      status: 200,
      body: {
        data: {
          id: "th-1",
          messages: [
            { id: "msg-1", from: { email: "founder@gmail.com" } },
            { id: "in-1", from: "Ana <ana@one.test>" },
          ],
        },
      },
    },
    "GET /api/v1/email/threads/th-none": {
      status: 200,
      body: { data: { id: "th-none", messageIds: ["a"] } },
    },
    "GET /api/v1/email/messages": {
      status: 200,
      body: {
        data: [
          { id: "u-1", from: { email: "Bo@Two.test" }, subject: "unsubscribe" },
        ],
      },
    },
  });
  const mail = zernioMail({ apiKey: "k", fetch: z.fetch });

  const url = await mail.connectLink(
    "prof-1",
    "http://127.0.0.1:3000/api/v1/outreach/mailbox/callback",
  );
  assert.equal(url, "https://accounts.google.com/o/x");
  const asked = new URL(z.calls[0]!.url);
  assert.equal(
    asked.searchParams.get("scopes"),
    "email",
    "Gmail is asked for with the email scope",
  );
  assert.equal(asked.searchParams.get("profileId"), "prof-1");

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
  assert.deepEqual(
    await mail.findUnsubscribes("acc-1", new Date("2026-12-22T00:00:00Z")),
    [{ id: "u-1", from: "bo@two.test", subject: "unsubscribe" }],
  );
  const findUrl = new URL(z.calls.at(-1)!.url);
  assert.equal(findUrl.searchParams.get("subject"), "unsubscribe");
  assert.equal(findUrl.searchParams.get("after"), "2026-12-22T00:00:00.000Z");

  // Zernio's answers as the founder reads them.
  assert.equal(
    mailError(412, { code: "account_scope_missing" }).kind,
    "disconnected",
  );
  assert.equal(mailError(401, {}).kind, "disconnected");
  assert.equal(mailError(429, { error: "email_send_cap_reached" }).kind, "cap");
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
