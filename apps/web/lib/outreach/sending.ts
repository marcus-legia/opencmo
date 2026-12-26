import "server-only";

import { randomBytes, timingSafeEqual } from "node:crypto";

import { cookies } from "next/headers";

import { ApiError, apiErrorFromPostgrest } from "@/lib/api/errors";
import { rpcOrThrow, type SupabaseClient } from "@/lib/api/handler";
import { requirePaid } from "@/lib/paid-first";
import { accountsStore } from "@/lib/departments/publish/accounts-store";
import { createAdminClient } from "@/lib/supabase/admin";

import { checkDomain } from "./domain";
import { readReply } from "./inbox";
import { MailError, mailAdapter, type MailAdapter } from "./mail";
import { MAILER } from "./replies";

/**
 * Cold outreach spec 05 on the server: connect the founder's Gmail, send one first email, let the mailbox go. The
 * database checks every rule (`outreach_send_begin`); this file only talks to Zernio and writes back what happened.
 */

function adapter(): MailAdapter {
  try {
    return mailAdapter();
  } catch (error) {
    if (error instanceof MailError) throw new ApiError(503, error.message);
    throw error;
  }
}

/**
 * One connect, one state: a random value in an HttpOnly cookie, sent along the return URL and required back. A
 * callback the founder's own browser did not start (a link someone else made) saves nothing.
 */
const STATE_COOKIE = "ferreto_gmail_state";
const STATE_PATH = "/api/v1/outreach/mailbox/callback";

async function newState(): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: STATE_PATH,
    maxAge: 15 * 60,
  });
  return state;
}

async function takeState(given: string | null): Promise<boolean> {
  const jar = await cookies();
  const kept = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: STATE_PATH });
  if (!kept || !given || kept.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(kept), Buffer.from(given));
}

export async function gmailConnectUrl(
  supabase: SupabaseClient,
  userId: string,
  callbackBase: string,
): Promise<string> {
  // A mailbox costs credits by the day, as a posting account does.
  await rpcOrThrow(supabase, "account_connect_check", {});
  const mail = adapter();
  const store = accountsStore(supabase);
  const known = await store.profileId(userId);
  const profile = await mail.profile(userId, known).catch(toApi);
  if (!known && mail.name === "zernio")
    await store.saveProfile(userId, profile);
  const back = new URL(STATE_PATH, callbackBase);
  back.searchParams.set("state", await newState());
  return mail.connectLink(profile, back.toString()).catch(toApi);
}

/** Zernio's redirect back: the mailbox is kept only when Zernio lists it under this founder's own profile. */
export async function finishGmail(
  supabase: SupabaseClient,
  userId: string,
  query: URLSearchParams,
): Promise<string | null> {
  if (!(await takeState(query.get("state"))))
    return "Gmail was not connected. Start again from Connect Gmail.";
  await requirePaid(supabase, userId);
  const mail = adapter();
  const known = await accountsStore(supabase).profileId(userId);
  const profile = await mail.profile(userId, known).catch(toApi);
  // Zernio API v2 names its connection: the account is read from it at Zernio, never taken from the browser.
  // The fake (local, checks) names the account itself.
  const connectionId = query.get("connectionId");
  const accountId = connectionId
    ? await mail.connectedMailbox(profile, connectionId).catch(toApi)
    : query.get("connected") === "google"
      ? query.get("accountId")
      : null;
  if (!accountId)
    return "Gmail was not connected. Start again from Connect Gmail.";
  const box = await mail.mailbox(profile, accountId).catch(toApi);
  if (!box) return "Gmail was not connected. Start again from Connect Gmail.";
  const { data: replaced, error } = await createAdminClient().rpc(
    "outreach_mailbox_save",
    { p_user: userId, p_account: box.accountId, p_address: box.address },
  );
  if (error) throw apiErrorFromPostgrest(error);
  // Another Gmail was connected before: it is no longer used, and Zernio bills it while it stays there.
  if (typeof replaced === "string" && replaced)
    await mail
      .disconnect(replaced)
      .catch((err) =>
        console.warn("[outreach] replaced mailbox not deleted at Zernio", err),
      );
  // What its domain says in DNS is there when they land on Settings. A DNS that is slow or down never fails the connect:
  // the hourly schedule reads it again. The fake mailbox has no domain to read.
  if (mail.name !== "fake")
    await Promise.race([
      checkDomain(createAdminClient(), userId, box.address).catch((err) =>
        console.warn("[outreach] domain not read", err),
      ),
      new Promise((done) => setTimeout(done, DOMAIN_WAIT_MS)),
    ]);
  return null;
}

const DOMAIN_WAIT_MS = 6_000;

/** The founder changed their DNS and asks again. The address is the one Google gave us, never one they type. */
export async function recheckDomain(
  supabase: SupabaseClient,
  userId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("outreach_mailboxes")
    .select("address")
    .eq("user_id", userId)
    .maybeSingle<{ address: string }>();
  if (error) throw apiErrorFromPostgrest(error);
  if (!data) throw new ApiError(409, "Connect your Gmail first.");
  await checkDomain(createAdminClient(), userId, data.address);
}

/** Zernio first, then here (as posting's Disconnect): a mailbox removed only here would stay billable there. */
export async function disconnectGmail(
  supabase: SupabaseClient,
  userId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("outreach_mailboxes")
    .select("zernio_account_id")
    .eq("user_id", userId)
    .maybeSingle<{ zernio_account_id: string }>();
  if (error) throw apiErrorFromPostgrest(error);
  if (!data) return;
  await adapter().disconnect(data.zernio_account_id).catch(toApi);
  await rpcOrThrow(supabase, "outreach_mailbox_remove", {
    p_account: data.zernio_account_id,
  });
}

/** The daily cleanup: mailboxes of founders whose plan lapsed, deleted at Zernio and then here. */
export async function disconnectLapsedMailboxes(
  admin: ReturnType<typeof createAdminClient>,
  mail: Pick<MailAdapter, "disconnect">,
  limit = 100,
): Promise<{ dropped: number; failed: number }> {
  const { data, error } = await admin.rpc("lapsed_outreach_mailboxes", {
    p_limit: limit,
  });
  if (error) throw new Error(`lapsed_outreach_mailboxes: ${error.code}`);
  let dropped = 0;
  let failed = 0;
  for (const row of (data ?? []) as {
    user_id: string;
    zernio_account_id: string;
  }[]) {
    try {
      await mail.disconnect(row.zernio_account_id);
      const { error: dropError } = await admin.rpc("outreach_mailbox_drop", {
        p_user: row.user_id,
        p_account: row.zernio_account_id,
      });
      if (dropError)
        throw new Error(`outreach_mailbox_drop: ${dropError.code}`);
      dropped++;
    } catch (err) {
      failed++;
      console.error(
        "[cleanup] could not disconnect a lapsed mailbox",
        err instanceof Error ? err.message : err,
      );
    }
  }
  return { dropped, failed };
}

type Begun = {
  message: string;
  account: string;
  to: string;
  subject: string;
  body: string;
  from: string;
};

/** The founder pressed Send: the rules in SQL, then Zernio, then sent or failed written back. */
export async function sendFirstEmail(
  supabase: SupabaseClient,
  userId: string,
  personId: string,
  subject: string,
  body: string,
): Promise<void> {
  // The plan sheet instead of a bare refusal; outreach_send_begin refuses a founder without a plan all the same.
  await requirePaid(supabase, userId);
  const mail = adapter();
  const begun = await rpcOrThrow<Begun>(supabase, "outreach_send_begin", {
    p_person: personId,
    p_subject: subject,
    p_body: body,
  });
  const admin = createAdminClient();
  try {
    const sent = await mail.send({
      accountId: begun.account,
      from: begun.from,
      to: begun.to,
      subject: begun.subject,
      text: begun.body,
      idempotencyKey: begun.message,
    });
    const { error } = await admin.rpc("outreach_send_done", {
      p_message: begun.message,
      p_provider: sent.id,
      p_thread: sent.threadId,
    });
    if (error) throw apiErrorFromPostgrest(error);
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    // No answer: Zernio may have sent it. The message stays in flight, so the next click sends it under the same key
    // and Zernio answers with the same email instead of a second one.
    if (error.kind === "unavailable") throw new ApiError(503, error.message);
    await admin.rpc("outreach_send_failed", {
      p_message: begun.message,
      p_error: error.kind,
      p_disconnected: error.kind === "disconnected",
    });
    throw new ApiError(422, error.message);
  }
}

type BegunReply = {
  message: string;
  account: string;
  to: string;
  body: string;
  replyTo: string;
  thread: string;
  from: string;
  kind: "follow_up" | "answer";
};

/**
 * Spec 06: a follow-up or the founder's answer, in the first email's thread. Before a follow-up the thread is read once:
 * if they wrote and the webhook missed it, that mail is read and sorted first, and a real reply stops the follow-up.
 */
export async function sendInThread(
  supabase: SupabaseClient,
  userId: string,
  personId: string,
  kind: "follow_up" | "answer",
  body: string,
  seenReply: string | null = null,
): Promise<void> {
  await requirePaid(supabase, userId);
  const mail = adapter();
  const begun = await rpcOrThrow<BegunReply>(supabase, "outreach_reply_begin", {
    p_person: personId,
    p_kind: kind,
    p_body: body,
    p_seen_reply: seenReply,
  });
  const admin = createAdminClient();
  const thread =
    kind === "follow_up"
      ? await theyWroteBack(admin, mail, begun, personId)
      : "silent";
  if (thread !== "silent") {
    await admin.rpc("outreach_send_failed", {
      p_message: begun.message,
      p_error: thread === "wrote" ? "they wrote back" : "reply not read yet",
      p_disconnected: false,
    });
    // Mail from them that is not sorted yet may be a "no": the follow-up waits for it.
    if (thread === "reading")
      throw new ApiError(
        503,
        "Ferreto is still reading a reply from them. Try again in a few minutes.",
      );
    throw new ApiError(409, "They wrote back. It's in Replies.");
  }
  try {
    const sent = await mail.reply({
      accountId: begun.account,
      from: begun.from,
      messageId: begun.replyTo,
      // Always the address checked by outreach_reply_begin: Zernio's default would be the replied-to message's sender.
      to: begun.to,
      text: begun.body,
      unsubscribe: kind === "follow_up",
      idempotencyKey: begun.message,
    });
    const { error } = await admin.rpc("outreach_send_done", {
      p_message: begun.message,
      p_provider: sent.id,
      p_thread: sent.threadId ?? begun.thread,
    });
    if (error) throw apiErrorFromPostgrest(error);
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    if (error.kind === "unavailable") throw new ApiError(503, error.message);
    await admin.rpc("outreach_send_failed", {
      p_message: begun.message,
      p_error: error.kind,
      p_disconnected: error.kind === "disconnected",
    });
    throw new ApiError(422, error.message);
  }
}

/**
 * Mail in the thread from someone other than the founder, read and sorted. "wrote": the person is no longer waiting;
 * "reading": a reply from them is noted but not sorted (it may be a "no"); "silent": the follow-up can go.
 */
async function theyWroteBack(
  admin: ReturnType<typeof createAdminClient>,
  mail: MailAdapter,
  begun: BegunReply,
  personId: string,
): Promise<"wrote" | "reading" | "silent"> {
  // Zernio's thread could not be read: the webhook is the main way replies arrive, and what it noted is checked below.
  const senders = await mail
    .threadSenders(begun.account, begun.thread)
    .catch(() => null);
  // A message whose sender could not be read counts as theirs: it is read and sorted before anything goes.
  const theirs = (senders ?? []).filter(
    (m) => m.from !== begun.from && !(m.from && MAILER.test(m.from)),
  );
  for (const m of theirs) {
    const { data: id, error } = await admin.rpc("outreach_inbox_note", {
      p_event: "reply",
      p_account: begun.account,
      p_message: m.id,
      p_thread: begun.thread,
      p_sent_message: null,
      p_recipient: null,
      p_bounce_type: null,
      p_bounce_action: null,
    });
    if (error) return "reading";
    if (typeof id === "string")
      await readReply(admin, mail, {
        id,
        accountId: begun.account,
        messageId: m.id,
      });
  }
  const [person, unread] = await Promise.all([
    admin
      .from("outreach_people")
      .select("state")
      .eq("id", personId)
      .maybeSingle<{ state: string }>(),
    admin
      .from("outreach_inbox")
      .select("id", { count: "exact", head: true })
      .eq("person_id", personId)
      .eq("event", "reply")
      .in("status", ["pending", "failed"]),
  ]);
  if (person.error || unread.error) return "reading";
  // An auto-reply leaves them waiting: the follow-up still goes.
  if (person.data?.state !== "sent") return "wrote";
  return (unread.count ?? 0) > 0 ? "reading" : "silent";
}

function toApi(error: unknown): never {
  if (error instanceof MailError)
    throw new ApiError(error.kind === "unavailable" ? 503 : 422, error.message);
  throw error;
}
