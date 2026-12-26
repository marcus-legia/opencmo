import { SUPPORT_EMAIL, type EmailMessage } from "./email";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The email to us when an agency asks for early access. "Reply" answers the person who asked. */
export function accessRequest(email: string, site: string): EmailMessage {
  const [from, web] = [oneLine(email), oneLine(site)];
  const text = `${from} asked for early access.\nWebsite: ${web}\n\nReply to this email to answer them.`;
  return { to: SUPPORT_EMAIL, subject: `Early access: ${web}`.slice(0, 200), text, html: `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`, replyTo: from };
}
