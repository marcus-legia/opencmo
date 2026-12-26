/**
 * What comes back after the first email (cold outreach spec 06): replies read from Zernio and sorted, unsubscribe mail,
 * silent threads closed. The webhook only notes a reply (`outreach_inbox_note`); reading it happens here, after the
 * webhook has answered, and again from the hourly schedule for any read that failed (five tries).
 *
 * The webhook's body is never trusted for who wrote or what they said: Zernio's docs do not name those fields, so the
 * reply is read back from Zernio by its id.
 */

import { MAILER, classifyReply, isUnsubscribeSubject } from "./replies";
import type { MailAdapter } from "./mail";

/** The few calls this file makes, as supabase-js answers them (the service-role client, or a fake in checks). */
export type InboxDb = {
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }>;
};

type Mail = Pick<MailAdapter, "readMessage" | "findUnsubscribes">;

/** One noted reply: read it, sort it, apply it. A failed read is counted and tried again by the schedule. */
export async function readReply(
  db: InboxDb,
  mail: Mail,
  row: { id: string; accountId: string; messageId: string },
): Promise<"reply" | "no" | "auto" | "ignored" | "retry"> {
  try {
    const email = await mail.readMessage(row.accountId, row.messageId);
    // A sender we cannot read is not "nobody": it is read again, and after five tries it holds the follow-ups.
    if (!email.from) throw new Error("the sender could not be read");
    const kind = classifyReply(email);
    const { data, error } = await db.rpc("outreach_inbox_apply", {
      p_id: row.id,
      p_from: email.from,
      p_subject: email.subject,
      p_body: email.text,
      p_kind: kind,
    });
    if (error)
      throw new Error(`outreach_inbox_apply: ${error.code ?? error.message}`);
    return data === "ignored" ? "ignored" : kind;
  } catch (err) {
    console.warn(
      "[outreach] reply not read yet",
      err instanceof Error ? err.message : err,
    );
    await db.rpc("outreach_inbox_retry", { p_id: row.id });
    return "retry";
  }
}

export async function readPendingReplies(
  db: InboxDb,
  mail: Mail,
  limit = 50,
): Promise<number> {
  const { data, error } = await db.rpc("outreach_inbox_pending", {
    p_limit: limit,
  });
  if (error)
    throw new Error(`outreach_inbox_pending: ${error.code ?? error.message}`);
  let read = 0;
  for (const r of (data ?? []) as {
    id: string;
    zernio_account_id: string;
    provider_message_id: string;
  }[]) {
    if (
      (await readReply(db, mail, {
        id: r.id,
        accountId: r.zernio_account_id,
        messageId: r.provider_message_id,
      })) !== "retry"
    ) {
      read++;
    }
  }
  return read;
}

/**
 * Gmail's unsubscribe button mails the founder's own address with the subject "unsubscribe" (the List-Unsubscribe
 * header on every email), in a new thread. Each mailbox that sent lately is searched for it; only an address the
 * founder wrote to is blocked (`outreach_unsubscribe_note`).
 */
export async function findUnsubscribes(
  db: InboxDb,
  mail: Mail,
): Promise<number> {
  const { data, error } = await db.rpc("outreach_unsubscribe_boxes", {
    p_limit: 200,
  });
  if (error)
    throw new Error(
      `outreach_unsubscribe_boxes: ${error.code ?? error.message}`,
    );
  let blocked = 0;
  for (const box of (data ?? []) as {
    zernio_account_id: string;
    since: string;
  }[]) {
    const started = new Date();
    try {
      const found = await mail.findUnsubscribes(
        box.zernio_account_id,
        new Date(box.since),
      );
      // Zernio having more than one search reads, or a sender we cannot read, means the next search starts from the
      // same place.
      let complete = found.complete;
      for (const m of found.messages) {
        let from = m.from;
        let subject = m.subject;
        if (!from || subject === null) {
          const read = await mail.readMessage(box.zernio_account_id, m.id);
          from = read.from;
          subject = read.subject;
        }
        if (!from && isUnsubscribeSubject(subject)) complete = false;
        // Zernio's search matches words in the subject: only the bare word is the button's mail.
        if (!from || MAILER.test(from) || !isUnsubscribeSubject(subject))
          continue;
        const { data: done, error: noteError } = await db.rpc(
          "outreach_unsubscribe_note",
          {
            p_account: box.zernio_account_id,
            p_message: m.id,
            p_from: from,
          },
        );
        if (noteError)
          throw new Error(
            `outreach_unsubscribe_note: ${noteError.code ?? noteError.message}`,
          );
        if (done === true) blocked++;
      }
      // Only a search that read everything moves the start of the next one; any search records its try, so a mailbox
      // that keeps coming back unfinished waits its turn behind the others.
      if (!complete)
        console.error(
          "[outreach] unsubscribe search not finished for a mailbox: searching again from the same start",
        );
      const { error: checkedError } = await db.rpc(
        "outreach_unsubscribe_checked",
        {
          p_account: box.zernio_account_id,
          p_at: started.toISOString(),
          p_done: complete,
        },
      );
      if (checkedError)
        throw new Error(
          `outreach_unsubscribe_checked: ${checkedError.code ?? checkedError.message}`,
        );
    } catch (err) {
      // One mailbox that cannot be read does not stop the others; the next hour searches it again from the same start.
      console.warn(
        "[outreach] unsubscribe search failed for a mailbox",
        err instanceof Error ? err.message : err,
      );
    }
  }
  return blocked;
}

/** The hourly part of spec 06: replies still to read, unsubscribe mail, silent threads closed, follow-ups written. Never throws. */
export async function outreachHourly(
  db: InboxDb,
  mail: Mail | null,
): Promise<void> {
  try {
    const { data, error } = await db.rpc("outreach_close_silent");
    if (error)
      throw new Error(`outreach_close_silent: ${error.code ?? error.message}`);
    if (Number(data) > 0)
      console.info(`[outreach] ${data} silent threads closed`);
  } catch (err) {
    console.error(
      "[outreach] silent threads not closed",
      err instanceof Error ? err.message : err,
    );
  }
  try {
    const { data, error } = await db.rpc("outreach_followups_start");
    if (error)
      throw new Error(`outreach_followups_start: ${error.code ?? error.message}`);
    if (Number(data) > 0)
      console.info(`[outreach] follow-ups queued for ${data} accounts`);
  } catch (err) {
    console.error(
      "[outreach] follow-ups not queued",
      err instanceof Error ? err.message : err,
    );
  }
  if (!mail) return; // Sending is not switched on here: nothing was ever sent through Zernio.
  try {
    await readPendingReplies(db, mail);
  } catch (err) {
    console.error(
      "[outreach] pending replies not read",
      err instanceof Error ? err.message : err,
    );
  }
  try {
    const n = await findUnsubscribes(db, mail);
    if (n > 0) console.info(`[outreach] ${n} unsubscribes blocked`);
  } catch (err) {
    console.error(
      "[outreach] unsubscribes not searched",
      err instanceof Error ? err.message : err,
    );
  }
}
