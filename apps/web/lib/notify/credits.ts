/**
 * Emails about credits (owner, 2026-12-26): low, out, and what an automatic top-up did. They are about the founder's own
 * money, so they go even when the morning email is off. SQL hands each one out once (`credit_notices_claim`,
 * `auto_topup_news_claim`); one that could not be sent is given back for the next hour.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EmailSender } from "./email";
import { button, emailLayout, escapeHtml, paragraph } from "./layout";

const SUPPORT = "support@ferreto.io";

export type CreditMail =
  | { kind: "low"; days: number }
  | { kind: "out" }
  | { kind: "charged"; dollars: number }
  | { kind: "failed"; dollars: number };

export function creditMail(m: CreditMail, appUrl: string): { subject: string; text: string; html: string } {
  const billing = `${appUrl.replace(/\/$/, "")}/app/billing`;
  const { subject, lines, action } = words(m);
  const footer = ["This email is about your credits, so it comes even when your morning emails are off."];
  return {
    subject,
    text: [...lines, `${action}: ${billing}`, "--", ...footer].join("\n\n"),
    html: emailLayout({
      preview: lines[0]!,
      eyebrow: "Credits",
      title: subject,
      body: [...lines.map((line) => paragraph(escapeHtml(line))), button(billing, action)].join(""),
      footer,
      links: [{ href: `mailto:${SUPPORT}`, label: SUPPORT }],
    }),
  };
}

function words(m: CreditMail): { subject: string; lines: string[]; action: string } {
  switch (m.kind) {
    case "low":
      return {
        subject: `Your credits last about ${m.days} more ${m.days === 1 ? "day" : "days"}`,
        lines: ["That is at the pace of the last week. When they run out, Ferreto stops finding people and writing posts.", "What you already approved still goes out."],
        action: "Add credits",
      };
    case "out":
      return {
        subject: "You are out of credits",
        lines: ["Ferreto has stopped finding people and writing posts. Everything it made is still there, and posts you approved still go out.", "Add credits and it carries on from where it stopped."],
        action: "Add credits",
      };
    case "charged":
      return {
        subject: `$${m.dollars} of credits added automatically`,
        lines: [`Your credits went under the amount you set, so Creem charged your saved card $${m.dollars}, plus tax where it applies.`, "You can change the amount or turn this off in Billing at any time."],
        action: "Open Billing",
      };
    case "failed":
      return {
        subject: "Your automatic top-up did not go through",
        lines: [`Creem could not charge your saved card $${m.dollars}, so nothing was taken. Automatic top-ups are off now, and we will not try the card again.`, "Add credits with a card that works, then turn them on again in Billing."],
        action: "Open Billing",
      };
  }
}

type Notice = { user_id: string; email: string | null; kind: "low" | "out"; days: number | null };
type News = { id: string; user_id: string; email: string | null; state: "charged" | "failed"; cents: number };

/** Returns how many went out. With no sender nothing is claimed, so nothing is lost. Never throws. */
export async function sendCreditEmails(admin: SupabaseClient, sender: EmailSender | null, opts: { appUrl: string }): Promise<number> {
  if (!sender) return 0;
  let sent = 0;
  const send = async (userId: string, email: string | null, mail: CreditMail, giveBack: () => PromiseLike<{ error: { message: string } | null }>) => {
    if (!email) return;
    try {
      // Loaded here so the wording above stays importable by pure checks.
      const [{ settingsFor }, { unsubscribeUrl }] = await Promise.all([import("./send"), import("./email")]);
      const notify = await settingsFor(admin, userId);
      await sender.send({ to: email, ...creditMail(mail, opts.appUrl), unsubscribeUrl: unsubscribeUrl(opts.appUrl, notify.unsubscribe_token) });
      sent += 1;
    } catch (err) {
      console.warn("[notify] credit email not sent", mail.kind, err instanceof Error ? err.message : err);
      const back = await giveBack();
      if (back.error) console.warn("[notify] credit email not given back", back.error.message);
    }
  };
  try {
    const news = await admin.rpc("auto_topup_news_claim", { p_limit: 50 });
    if (news.error) throw new Error(`auto_topup_news_claim: ${news.error.message}`);
    for (const n of (news.data ?? []) as News[]) {
      await send(n.user_id, n.email, { kind: n.state, dollars: n.cents / 100 }, () => admin.rpc("auto_topup_news_release", { p_id: n.id }));
    }
    const notices = await admin.rpc("credit_notices_claim", { p_limit: 50 });
    if (notices.error) throw new Error(`credit_notices_claim: ${notices.error.message}`);
    for (const n of (notices.data ?? []) as Notice[]) {
      await send(n.user_id, n.email, n.kind === "low" ? { kind: "low", days: n.days ?? 1 } : { kind: "out" }, () => admin.rpc("credit_notice_release", { p_user: n.user_id, p_kind: n.kind }));
    }
  } catch (err) {
    console.error("[notify] credit emails", err instanceof Error ? err.message : err);
  }
  return sent;
}
