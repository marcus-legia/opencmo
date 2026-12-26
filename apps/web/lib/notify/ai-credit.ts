/**
 * The email to us when Anthropic refuses a call because the account has no credit left: every agent stops, and until now
 * only the customers noticed. At most one a day (UTC): the same `Idempotency-Key` from every server instance, which
 * Resend sends once, so no table is needed. The email's words must not change within a day, or Resend answers 409.
 */
import { outOfCredit } from "../llm-health";

import { SUPPORT_EMAIL, emailSender, type EmailMessage, type EmailSender } from "./email";
import { button, emailLayout, paragraph } from "./layout";

const BILLING = "https://platform.claude.com/settings/billing";
/** After a send that failed, wait before the next try: every customer's failed call comes through here. */
const RETRY_MS = 10 * 60_000;

export function outOfCreditMail(): EmailMessage {
  const lines = [
    "Anthropic just refused a call because the credit balance is too low. Ferreto cannot write emails, answers or posts, or read a new customer's website, until you add credit.",
    "Customers see that the problem is on our side. Tasks that failed were not charged.",
  ];
  const footer = "Sent at most once a day, for as long as calls are refused.";
  return {
    to: SUPPORT_EMAIL,
    subject: "Anthropic is out of credit: Ferreto's AI has stopped",
    text: [...lines, `Add credit: ${BILLING}`, "--", footer].join("\n\n"),
    html: emailLayout({
      preview: lines[0]!,
      title: "Anthropic is out of credit",
      body: lines.map((line) => paragraph(line)).join("") + button(BILLING, "Add credit"),
      footer: [footer],
      links: [],
    }),
  };
}

let toldDay = "";
let nextTry = 0;

/** Call with any error of a call on the shared key. Does nothing unless it means "no credit". Never throws. */
export async function tellOwnerOutOfCredit(error: unknown, sender: EmailSender | null = emailSender(), now: number = Date.now()): Promise<void> {
  const day = new Date(now).toISOString().slice(0, 10);
  if (!sender || !outOfCredit(error) || toldDay === day || now < nextTry) return;
  // Set before the send, so calls that fail together do not all wait for it.
  nextTry = now + RETRY_MS;
  try {
    await sender.send({ ...outOfCreditMail(), idempotencyKey: `ai-credit/${day}` });
    toldDay = day;
  } catch (err) {
    console.warn("[notify] out of credit email not sent", err instanceof Error ? err.message : err);
  }
}

/** For the checks. */
export function forgetOutOfCredit(): void {
  toldDay = "";
  nextTry = 0;
}
