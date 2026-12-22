import "server-only";

import { ApiError, apiErrorFromPostgrest } from "@/lib/api/errors";
import { rpcOrThrow, type SupabaseClient } from "@/lib/api/handler";
import { accountsStore } from "@/lib/departments/publish/accounts-store";
import { requirePaid } from "@/lib/paid-first";
import { createAdminClient } from "@/lib/supabase/admin";

import { MailError, mailAdapter, type MailAdapter } from "./mail";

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

export async function gmailConnectUrl(
  supabase: SupabaseClient,
  userId: string,
  callbackBase: string,
): Promise<string> {
  // A mailbox costs Ferreto a Zernio account (as posting accounts do, owner 2026-11-26): a plan first.
  await requirePaid(supabase, userId);
  const mail = adapter();
  const store = accountsStore(supabase);
  const known = await store.profileId(userId);
  const profile = await mail.profile(userId, known).catch(toApi);
  if (!known && mail.name === "zernio")
    await store.saveProfile(userId, profile);
  const back = new URL("/api/v1/outreach/mailbox/callback", callbackBase);
  return mail.connectLink(profile, back.toString()).catch(toApi);
}

/** Zernio's redirect back: the mailbox is kept only when Zernio lists it under this founder's own profile. */
export async function finishGmail(
  supabase: SupabaseClient,
  userId: string,
  query: URLSearchParams,
): Promise<string | null> {
  const mail = adapter();
  const accountId = query.get("accountId");
  const known = await accountsStore(supabase).profileId(userId);
  const profile = await mail.profile(userId, known).catch(toApi);
  if (!accountId || query.get("connected") !== "google")
    return "Gmail was not connected. Start again from Connect Gmail.";
  const box = await mail.mailbox(profile, accountId).catch(toApi);
  if (!box) return "Gmail was not connected. Start again from Connect Gmail.";
  const { error } = await createAdminClient().rpc("outreach_mailbox_save", {
    p_user: userId,
    p_account: box.accountId,
    p_address: box.address,
  });
  if (error) throw apiErrorFromPostgrest(error);
  return null;
}

export async function disconnectGmail(supabase: SupabaseClient): Promise<void> {
  const account = await rpcOrThrow<string | null>(
    supabase,
    "outreach_mailbox_remove",
    {},
  );
  // Gone here first: the founder sees it gone even if Zernio is slow; a failed delete there is only logged.
  if (account)
    await adapter()
      .disconnect(account)
      .catch((error) =>
        console.warn("[outreach] Zernio disconnect failed", error),
      );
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
  personId: string,
  subject: string,
  body: string,
): Promise<void> {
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

function toApi(error: unknown): never {
  if (error instanceof MailError)
    throw new ApiError(error.kind === "unavailable" ? 503 : 422, error.message);
  throw error;
}
