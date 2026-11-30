import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { escapeHtml } from "@/lib/cmo/digest";

import { unsubscribeUrl, type EmailSender } from "./email";
import { settingsFor } from "./send";

/**
 * The trial reminder (hard paywall, owner 2026-11-30): one email a day before a 3-day trial turns into the first
 * payment, so nobody is charged without warning. It goes even to founders who turned the digest off: it is about their
 * money, not their cards. `trial_reminder_claim` makes a second cron run send nothing twice; a failed send gives the
 * claim back for the next hour.
 */

type Due = { subscription_id: string; user_id: string; email: string; ends_at: string; price_cents: number | null; interval: string | null };

export function trialReminder(input: { endsAt: Date; priceCents: number | null; interval: string | null; appUrl: string }): { subject: string; text: string; html: string } {
  const day = input.endsAt.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  const price = input.priceCents != null ? `$${(input.priceCents / 100).toFixed(input.priceCents % 100 ? 2 : 0)}` : "your plan's price";
  const per = input.interval === "year" ? " for the year" : input.interval === "quarter" ? " for the next 3 months" : input.interval === "month" ? " for the month" : "";
  const billing = `${input.appUrl.replace(/\/$/, "")}/app/billing`;
  const lines = [
    `Your Ferreto trial ends on ${day}.`,
    `On that day your card is charged ${price}${per}, and your plan goes on with its monthly credits.`,
    `To stop it, cancel in Billing before then and you pay nothing: ${billing}`,
  ];
  return {
    subject: `Your Ferreto trial ends on ${day}`,
    text: lines.join("\n\n"),
    html: `<div style="font:15px/1.6 Inter,sans-serif;color:#111">${lines
      .slice(0, 2)
      .map((l) => `<p>${escapeHtml(l)}</p>`)
      .join("")}<p>To stop it, cancel in <a href="${escapeHtml(billing)}">Billing</a> before then and you pay nothing.</p></div>`,
  };
}

/** Sends the reminders due now; returns how many went out. */
export async function sendTrialReminders(admin: SupabaseClient, sender: EmailSender, opts: { appUrl: string; deadline: number }): Promise<number> {
  const { data, error } = await admin.rpc("trial_reminders_due", { p_limit: 200 });
  if (error) throw new Error(`trial_reminders_due: ${error.message}`);
  let sent = 0;
  for (const row of (data ?? []) as Due[]) {
    if (Date.now() > opts.deadline) break;
    const claim = await admin.rpc("trial_reminder_claim", { p_subscription: row.subscription_id });
    if (claim.error || claim.data !== true) continue;
    try {
      const notify = await settingsFor(admin, row.user_id);
      const mail = trialReminder({ endsAt: new Date(row.ends_at), priceCents: row.price_cents, interval: row.interval, appUrl: opts.appUrl });
      await sender.send({ to: row.email, ...mail, unsubscribeUrl: unsubscribeUrl(opts.appUrl, notify.unsubscribe_token) });
      sent += 1;
    } catch (err) {
      console.warn("[notify] trial reminder not sent", row.subscription_id, err instanceof Error ? err.message : err);
      const release = await admin.rpc("trial_reminder_claim", { p_subscription: row.subscription_id, p_claim: false });
      if (release.error) console.warn("[notify] trial reminder claim not released", release.error.message);
    }
  }
  return sent;
}
