/**
 * Cold outreach spec 06, the after-send work against a fake database and the fake Gmail: a reply is read back and
 * sorted, a failed read is counted, unsubscribe mail is matched only on the bare word, and the hourly part never throws.
 * Run: npx tsx lib/outreach/inbox.check.ts
 */
import assert from "node:assert/strict";

import {
  findUnsubscribes,
  outreachHourly,
  readPendingReplies,
  readReply,
  type InboxDb,
} from "./inbox";
import { fakeMail, fakeReplyId, MailError, type MailAdapter } from "./mail";

function fakeDb(answers: Record<string, unknown> = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db: InboxDb = {
    rpc: async (name, args = {}) => {
      calls.push({ name, args });
      if (name === "outreach_inbox_apply")
        return { data: args.p_kind, error: null };
      return { data: answers[name] ?? null, error: null };
    },
  };
  return { db, calls };
}

async function main() {
  const mail = fakeMail();

  // A reply is read back by its id, sorted by code, and applied.
  const no = fakeDb();
  const id = fakeReplyId({
    from: "Ana <ana@one.test>",
    subject: "Re: Hi",
    text: "No thanks",
  });
  assert.equal(
    await readReply(no.db, mail, { id: "i1", accountId: "acc", messageId: id }),
    "no",
  );
  assert.deepEqual(no.calls[0], {
    name: "outreach_inbox_apply",
    args: {
      p_id: "i1",
      p_from: "ana@one.test",
      p_subject: "Re: Hi",
      p_body: "No thanks",
      p_kind: "no",
    },
  });
  const auto = fakeDb();
  const away = fakeReplyId({
    from: "a@b.test",
    subject: "Out of office",
    text: "Away",
  });
  assert.equal(
    await readReply(auto.db, mail, {
      id: "i2",
      accountId: "acc",
      messageId: away,
    }),
    "auto",
  );

  // Zernio could not be read: counted, and the schedule tries again.
  const down = fakeDb();
  assert.equal(
    await readReply(down.db, mail, {
      id: "i3",
      accountId: "acc",
      messageId: "real-id",
    }),
    "retry",
  );
  assert.deepEqual(
    down.calls.map((c) => c.name),
    ["outreach_inbox_retry"],
  );

  // A sender that cannot be read is not a reply from nobody: read again later, never applied.
  const unknown = fakeDb();
  assert.equal(
    await readReply(unknown.db, mail, {
      id: "i4",
      accountId: "acc",
      messageId: fakeReplyId({
        from: '"<a@x.test>" <b@x.test>, c@y.test',
        subject: "Re: Hi",
        text: "No",
      }),
    }),
    "retry",
  );
  assert.deepEqual(
    unknown.calls.map((c) => c.name),
    ["outreach_inbox_retry"],
  );

  const pending = fakeDb({
    outreach_inbox_pending: [
      { id: "p1", zernio_account_id: "acc", provider_message_id: id },
      { id: "p2", zernio_account_id: "acc", provider_message_id: "real-id" },
    ],
  });
  assert.equal(
    await readPendingReplies(pending.db, mail),
    1,
    "one read, one left for later",
  );

  // Unsubscribe mail: the bare word only, never a mail server, read back when the search gives no sender.
  const boxMail: Pick<MailAdapter, "readMessage" | "findUnsubscribes"> = {
    readMessage: async (_a, m) => ({
      id: m,
      threadId: null,
      from: "late@x.test",
      subject: "unsubscribe",
      text: null,
      headers: {},
    }),
    findUnsubscribes: async () => ({
      messages: [
        { id: "u1", from: "bo@two.test", subject: "unsubscribe" },
        { id: "u2", from: "bo@two.test", subject: "Re: unsubscribe me later" },
        { id: "u3", from: "mailer-daemon@google.com", subject: "unsubscribe" },
        { id: "u4", from: null, subject: null },
      ],
      complete: true,
    }),
  };
  const unsub = fakeDb({
    outreach_unsubscribe_boxes: [
      { zernio_account_id: "acc", since: "2026-12-22T00:00:00Z" },
    ],
    outreach_unsubscribe_note: true,
  });
  assert.equal(await findUnsubscribes(unsub.db, boxMail), 2);
  assert.deepEqual(
    unsub.calls
      .filter((c) => c.name === "outreach_unsubscribe_note")
      .map((c) => [c.args.p_message, c.args.p_from]),
    [
      ["u1", "bo@two.test"],
      ["u4", "late@x.test"],
    ],
  );
  // A search that went through moves the next one's start; a failed one (below) does not.
  assert.equal(
    unsub.calls.filter((c) => c.name === "outreach_unsubscribe_checked").length,
    1,
  );

  // Zernio had more than one search reads: the start of the next search stays where it was.
  const fullMail: Pick<MailAdapter, "readMessage" | "findUnsubscribes"> = {
    readMessage: boxMail.readMessage,
    findUnsubscribes: async () => ({
      messages: [{ id: "f0", from: "bo@two.test", subject: "unsubscribe" }],
      complete: false,
    }),
  };
  const full = fakeDb({
    outreach_unsubscribe_boxes: [
      { zernio_account_id: "acc", since: "2026-12-22T00:00:00Z" },
    ],
    outreach_unsubscribe_note: false,
  });
  await findUnsubscribes(full.db, fullMail);
  assert.deepEqual(
    full.calls
      .filter((c) => c.name === "outreach_unsubscribe_checked")
      .map((c) => c.args.p_done),
    [false],
    "the try is recorded, the start stays",
  );

  // One mailbox that fails does not stop the hourly work, and it never throws.
  const failing: Pick<MailAdapter, "readMessage" | "findUnsubscribes"> = {
    readMessage: async () => {
      throw new MailError("unavailable", "down");
    },
    findUnsubscribes: async () => {
      throw new MailError("unavailable", "down");
    },
  };
  const hourly = fakeDb({
    outreach_close_silent: 2,
    outreach_unsubscribe_boxes: [
      { zernio_account_id: "acc", since: "2026-12-22T00:00:00Z" },
    ],
  });
  await outreachHourly(hourly.db, failing);
  assert.deepEqual(
    hourly.calls.map((c) => c.name),
    [
      "outreach_close_silent",
      "outreach_followups_start",
      "outreach_inbox_pending",
      "outreach_unsubscribe_boxes",
    ],
  );
  // Sending not switched on: no mail is read.
  const off = fakeDb();
  await outreachHourly(off.db, null);
  assert.deepEqual(
    off.calls.map((c) => c.name),
    ["outreach_close_silent", "outreach_followups_start"],
  );

  console.log("outreach inbox: ok");
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
