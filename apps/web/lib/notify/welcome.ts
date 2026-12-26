import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { SUPPORT_EMAIL, type EmailSender } from "./email";
import { button, emailLayout, escapeHtml, item, paragraph } from "./layout";

/**
 * The welcome email (owner, 2026-12-01): one email the first time a founder signs in. `email_log_claim('welcome')`
 * decides "first": a profile less than a day old and no welcome sent before, so a second sign-in, two tabs or an account
 * from before this shipped send nothing. A failed send gives the claim back for the next sign-in.
 */

const STEPS = [
  ["Paste your website", "Ferreto works out what you sell and who buys it. You pick the places to look in."],
  ["Read the first emails", "Each business comes with what they do, why it’s worth writing to them, and an email. Change any word."],
  ["Press Send", "It goes out from your own Gmail. If they stay quiet, a follow-up is ready on day 3 and day 7. If they write back, we email you."],
] as const;

export function welcomeEmail(input: { appUrl: string }): { subject: string; text: string; html: string } {
  const app = `${input.appUrl.replace(/\/$/, "")}/app`;
  const subject = "Welcome to Ferreto";
  const intro = "Ferreto finds businesses that could use your work, finds an email address for each one, and writes the first email. You read it and press Send.";
  const posts = "It also writes posts for LinkedIn, X, Threads, Facebook and Reddit. They wait for your OK too.";
  const text = [
    intro,
    ...STEPS.map(([title, body], i) => `${i + 1}. ${title}. ${body}`),
    posts,
    `Start with your website at ${app}`,
    `Questions? Reply to this email. ${SUPPORT_EMAIL} reaches us too.`,
  ].join("\n\n");
  return {
    subject,
    text,
    html: emailLayout({
      preview: "Paste your website, and read the first emails it writes for you.",
      title: subject,
      body: [
        paragraph(escapeHtml(intro), { margin: "0 0 24px" }),
        ...STEPS.map(([title, body], i) => item({ mark: String(i + 1), title, note: body, first: i === 0 })),
        button(app, "Start with your website", { margin: "14px 0 24px" }),
        paragraph(escapeHtml(posts), { muted: true }),
        paragraph("Questions? Reply to this email and it reaches us.", { muted: true, margin: "0" }),
      ].join(""),
      footer: ["You get this email once, because you just signed up for Ferreto."],
      links: [{ href: `mailto:${SUPPORT_EMAIL}`, label: SUPPORT_EMAIL }],
    }),
  };
}

/**
 * Sends the welcome email if this is the founder's first sign-in. Never throws: the caller is the sign-in redirect, and
 * an email must never block a sign-in.
 */
export async function sendWelcome(admin: SupabaseClient, sender: EmailSender, user: { id: string; email: string | null | undefined }, opts: { appUrl: string }): Promise<boolean> {
  if (!user.email) return false;
  try {
    const mail = welcomeEmail({ appUrl: opts.appUrl });
    const { data, error } = await admin.rpc("email_log_claim", { p_user: user.id, p_kind: "welcome", p_approval_ids: [], p_subject: mail.subject });
    if (error) throw new Error(`email_log_claim: ${error.message}`);
    const claim = ((data ?? []) as { log_id: string }[])[0];
    if (!claim) return false;
    try {
      const sent = await sender.send({ to: user.email, ...mail, idempotencyKey: `welcome/${user.id}` });
      await admin.rpc("email_log_done", { p_log: claim.log_id, p_provider_id: sent.id, p_error: null });
      return true;
    } catch (err) {
      await admin.rpc("email_log_done", { p_log: claim.log_id, p_provider_id: null, p_error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  } catch (err) {
    console.warn("[notify] welcome email not sent", user.id, err instanceof Error ? err.message : err);
    return false;
  }
}
