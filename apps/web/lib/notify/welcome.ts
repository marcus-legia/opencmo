import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { SUPPORT_EMAIL, unsubscribeUrl, type EmailSender } from "./email";
import { button, emailLayout, escapeHtml, item, link, paragraph } from "./layout";
import { settingsFor } from "./send";

/**
 * The welcome email (owner, 2026-12-01): one email the first time a founder signs in. `email_log_claim('welcome')`
 * decides "first": a profile less than a day old and no welcome sent before, so a second sign-in, two tabs or an account
 * from before this shipped send nothing. A failed send gives the claim back for the next sign-in.
 */

const STEPS = [
  ["Step 1", "Add your website", "Ferreto reads it to learn what you sell and who it is for."],
  ["Step 2", "Review the people it finds", "Each one comes with quotes from their own thread that show why it matched."],
  ["Step 3", "Send the replies you like", "Edit a draft and send it from your own account. Nothing goes out unless you send it."],
] as const;

export function welcomeEmail(input: { appUrl: string }): { subject: string; text: string; html: string } {
  const app = `${input.appUrl.replace(/\/$/, "")}/app`;
  const subject = "Welcome to Ferreto";
  const intro = "Ferreto finds people on Reddit, Hacker News, Threads and Facebook groups who describe the problem you solve, and drafts a reply to each one.";
  const help = `Questions? Reply to this email or write to ${SUPPORT_EMAIL}.`;
  const text = [
    intro,
    ...STEPS.map(([, title, body], i) => `${i + 1}. ${title}. ${body}`),
    `Open Ferreto at ${app}`,
    help,
  ].join("\n\n");
  return {
    subject,
    text,
    html: emailLayout({
      preview: "Add your website and Ferreto starts looking for the people asking for what you built.",
      eyebrow: "Welcome",
      title: subject,
      body: [
        paragraph(escapeHtml(intro)),
        ...STEPS.map(([meta, title, body], i) => item({ meta, title, href: app, note: body, first: i === 0 })),
        button(app, "Open Ferreto"),
        paragraph(`Questions? Reply to this email or write to ${link(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL)}.`, { muted: true, margin: "20px 0 0" }),
      ].join(""),
      footer: ["You get this email once, because you just signed up for Ferreto."],
      links: [],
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
    const notify = await settingsFor(admin, user.id);
    const { data, error } = await admin.rpc("email_log_claim", { p_user: user.id, p_kind: "welcome", p_approval_ids: [], p_subject: mail.subject });
    if (error) throw new Error(`email_log_claim: ${error.message}`);
    const claim = ((data ?? []) as { log_id: string }[])[0];
    if (!claim) return false;
    try {
      const sent = await sender.send({ to: user.email, ...mail, unsubscribeUrl: unsubscribeUrl(opts.appUrl, notify.unsubscribe_token) });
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
