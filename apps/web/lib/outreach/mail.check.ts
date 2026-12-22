/**
 * The Gmail adapter (cold outreach spec 05) against a fake Zernio: what is asked for, what is sent, what is refused.
 * Run: npx tsx lib/outreach/mail.check.ts
 */
import assert from "node:assert/strict";

import {
  fakeMail,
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
  });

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

  console.log("outreach mail: ok");
}

void main();
