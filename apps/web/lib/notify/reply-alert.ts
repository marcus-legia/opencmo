/**
 * Someone wrote back to a cold email (owner, 2026-12-25): the founder is told at once, by email and by push, because an
 * answer the same day is worth more than one next week. Each reply is claimed once in SQL
 * (`outreach_reply_alerts_claim`), so the webhook and the hourly schedule never both send it; a failed email gives its
 * claim back for the next hour. The email carries the start of their words and opens the Replies tab; it never answers
 * for the founder.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EmailSender } from "./email";
import { button, emailLayout, paragraph, replyPanel } from "./layout";
import type { Vapid } from "./push";

const SUPPORT = "support@ferreto.io";
const WORDS_MAX = 600;

export type ReplyAlert = {
  name: string;
  personName: string | null;
  from: string | null;
  body: string | null;
};

/** The push's line, and the email's subject: who, never what (a lock screen is not private). */
export function replyAlertLine(a: Pick<ReplyAlert, "name" | "personName">): string {
  const who = a.personName ? `${a.personName} from ${a.name}` : a.name;
  return `${who.replace(/\s+/g, " ").trim().slice(0, 120)} wrote back`;
}

export function buildReplyAlert(a: ReplyAlert, appUrl: string, stopUrl?: string): { subject: string; text: string; html: string } {
  const base = appUrl.replace(/\/$/, "");
  const replies = `${base}/app/agents/email/replies`;
  const settings = stopUrl ?? `${base}/app/agents/email/settings`;
  const subject = replyAlertLine(a);
  const words = (a.body ?? "").trim();
  const shown = words.length > WORDS_MAX ? `${words.slice(0, WORDS_MAX).trimEnd()}…` : words;
  const footer = ["Nothing goes out until you press Send."];
  return {
    subject,
    text: [
      `${subject}.`,
      ...(shown ? ["", shown] : []),
      "",
      `Answer: ${replies}`,
      "--",
      ...footer,
      `Turn these emails off: ${settings}`,
    ].join("\n"),
    html: emailLayout({
      preview: shown.replace(/\s+/g, " ").slice(0, 160) || subject,
      title: subject,
      body: [
        shown
          ? replyPanel({ name: a.name, person: a.personName, meta: a.from, words: shown, action: { href: replies, label: "Answer" } })
          : paragraph("They sent no text. Open the conversation to see it.") + button(replies, "Open the conversation"),
        shown ? paragraph("Ferreto drafts an answer you can change before you send it.", { muted: true, margin: "4px 0 0" }) : "",
      ].join(""),
      footer,
      links: [
        { href: settings, label: "Turn these emails off" },
        { href: `mailto:${SUPPORT}`, label: SUPPORT },
      ],
    }),
  };
}

type Claimed = {
  inbox_id: string;
  user_id: string;
  email: string | null;
  name: string;
  person_name: string | null;
  from_email: string | null;
  body: string | null;
  wants_email: boolean;
  wants_push: boolean;
};

/**
 * Tells founders about every reply nobody was told about yet. Safe to call at any time, from the webhook right after a
 * reply is read and from the hourly schedule. With no way to tell them (no email key, no push keys) nothing is
 * claimed, so nothing is lost. Returns how many emails went out. Never throws: a reply is saved whatever happens here.
 */
export async function sendReplyAlerts(
  admin: SupabaseClient,
  sender: EmailSender | null,
  vapid: Vapid | null,
  opts: { appUrl: string; doFetch?: typeof fetch },
): Promise<number> {
  if (!sender && !vapid) return 0;
  let sent = 0;
  try {
    const { data, error } = await admin.rpc("outreach_reply_alerts_claim", { p_limit: 20 });
    if (error) throw new Error(`outreach_reply_alerts_claim: ${error.message}`);
    for (const row of (data ?? []) as Claimed[]) {
      if (vapid && row.wants_push) await pushReply(admin, vapid, row.user_id, opts.doFetch);
      if (!sender || !row.wants_email || !row.email) continue;
      try {
        // Loaded here so the wording above stays importable by pure checks.
        const [{ settingsFor }, { unsubscribeUrl }] = await Promise.all([import("./send"), import("./email")]);
        const notify = await settingsFor(admin, row.user_id);
        const stop = unsubscribeUrl(opts.appUrl, notify.unsubscribe_token, "replies");
        const mail = buildReplyAlert({ name: row.name, personName: row.person_name, from: row.from_email, body: row.body }, opts.appUrl, stop);
        await sender.send({ to: row.email, ...mail, unsubscribeUrl: stop, idempotencyKey: `reply/${row.inbox_id}` });
        sent += 1;
      } catch (err) {
        console.warn("[notify] reply alert not sent", row.inbox_id, err instanceof Error ? err.message : err);
        const back = await admin.rpc("outreach_reply_alert_release", { p_id: row.inbox_id });
        if (back.error) console.warn("[notify] reply alert not released", back.error.message);
      }
    }
  } catch (err) {
    console.error("[notify] reply alerts", err instanceof Error ? err.message : err);
  }
  return sent;
}

/** One empty push to each of the founder's browsers; the service worker asks `/api/v1/notify/next` what to say. */
async function pushReply(admin: SupabaseClient, vapid: Vapid, userId: string, doFetch: typeof fetch = fetch): Promise<void> {
  try {
    const { PUSH_BATCH, sendPush } = await import("./push");
    const { data, error } = await admin.from("push_subscriptions").select("id, endpoint").eq("user_id", userId).order("failures").limit(PUSH_BATCH);
    if (error) throw new Error(error.message);
    await Promise.all(
      ((data ?? []) as { id: string; endpoint: string }[]).map(async (s) => {
        const status = await sendPush(vapid, s.endpoint, doFetch);
        await admin.rpc("push_done", { p_subscription: s.id, p_status: status });
      }),
    );
  } catch (err) {
    console.warn("[notify] reply push", err instanceof Error ? err.message : err);
  }
}
