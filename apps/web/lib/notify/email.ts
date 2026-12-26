/**
 * Sending an email (P6 C0). The emails themselves: the morning email and the weekly report (`send.ts`), the welcome,
 * "someone wrote back" (`reply-alert.ts`), credits (`credits.ts`), the trial reminder, and a lost connection or an account
 * about to be deleted (`account-notices.ts`), and to us when Anthropic is out of credit (`ai-credit.ts`). `docs/emails.md` lists them.
 * An email only opens a card behind login; nothing in it decides (mail scanners open links), so there is no approve
 * link, and the unsubscribe link asks before it acts.
 *
 * Where it goes, like the publish adapter: Resend only with `RESEND_API_KEY` **and** `OPENCMO_EMAIL_LIVE=1` (the key
 * alone is in production's `.env.local`, which local scripts read), the local stack's mail catcher with
 * `OPENCMO_DIGEST_LOCAL_MAIL=1`, otherwise nowhere (the digest still shows on the Dashboard). The key goes only to
 * Resend's own host.
 */

import { isProduction } from "@/lib/production";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /**
   * The page that asks before unsubscribing, also sent as `List-Unsubscribe` for the mail client's own button. Only on an
   * email the founder can stop: on one about their money or account the button would promise what it does not do.
   */
  unsubscribeUrl?: string;
  /** The same for every try at one email. Resend keeps it for 24 hours, so a try that timed out after it went is not sent twice. */
  idempotencyKey?: string;
  /** Who "Reply" writes to; our support address when left out. */
  replyTo?: string;
};

export type EmailSender = { readonly name: "resend" | "local"; send(message: EmailMessage): Promise<{ id: string }> };

export class EmailError extends Error {}

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;
/** Resend's limit is per second, so a busy hour of morning emails waits a moment instead of losing one for an hour. */
const BUSY_WAIT_MS = 1_200;
export const SUPPORT_EMAIL = "support@ferreto.io";

export function emailSender(env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch): EmailSender | null {
  const key = env.RESEND_API_KEY?.trim();
  if (key && env.OPENCMO_EMAIL_LIVE === "1") return resendSender(key, env.OPENCMO_EMAIL_FROM?.trim() || "Ferreto <hello@ferreto.io>", doFetch);
  if (env.OPENCMO_DIGEST_LOCAL_MAIL === "1" && !isProduction()) return localSender((env.OPENCMO_LOCAL_MAIL_URL ?? "http://127.0.0.1:54324").replace(/\/$/, ""), doFetch);
  return null;
}

function resendSender(key: string, from: string, doFetch: typeof fetch): EmailSender {
  return {
    name: "resend",
    async send(m) {
      const post = () =>
        doFetch(RESEND_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            ...(m.idempotencyKey ? { "Idempotency-Key": m.idempotencyKey.slice(0, 256) } : {}),
          },
          body: JSON.stringify({
            from,
            to: [m.to],
            subject: m.subject,
            text: m.text,
            html: m.html,
            reply_to: m.replyTo ?? SUPPORT_EMAIL,
            // RFC 8058: the mail client's own unsubscribe button posts to the same page, which then acts at once.
            ...(m.unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${m.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
          }),
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      let res: Response;
      try {
        res = await post();
        if (res.status === 429) {
          await new Promise((done) => setTimeout(done, BUSY_WAIT_MS));
          res = await post();
        }
      } catch {
        throw new EmailError("The email service did not answer.");
      }
      const body = (await res.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
      // The key was used for an earlier try whose words differed a little: that one went out.
      if (res.status === 409 && body?.name === "invalid_idempotent_request") return { id: "already-sent" };
      if (!res.ok || typeof body?.id !== "string") throw new EmailError(`The email service refused it (${res.status}).`);
      return { id: body.id.slice(0, 100) };
    },
  };
}

/** The local stack's mail catcher (Inbucket/Mailpit HTTP send API), so a digest can be opened in dev and e2e. */
function localSender(base: string, doFetch: typeof fetch): EmailSender {
  return {
    name: "local",
    async send(m) {
      const res = await doFetch(`${base}/api/v1/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          From: { Email: "hello@ferreto.local", Name: "Ferreto" },
          To: [{ Email: m.to }],
          Subject: m.subject,
          Text: m.text,
          HTML: m.html,
          ...(m.unsubscribeUrl ? { Headers: { "List-Unsubscribe": `<${m.unsubscribeUrl}>` } } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new EmailError(`local mail answered ${res.status}`);
      const body = (await res.json().catch(() => null)) as { ID?: unknown } | null;
      return { id: typeof body?.ID === "string" ? body.ID.slice(0, 100) : "local" };
    },
  };
}

/** What one link stops: the morning email with the weekly report, or "someone wrote back". */
export type EmailList = "morning" | "replies";

export function unsubscribeUrl(appUrl: string, token: string, list: EmailList = "morning"): string {
  return `${appUrl.replace(/\/$/, "")}/unsubscribe?token=${encodeURIComponent(token)}${list === "morning" ? "" : `&list=${list}`}`;
}
