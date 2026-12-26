import { SUPPORT_EMAIL, type EmailMessage } from "./email";
import { EMAIL, button, emailLayout, item } from "./layout";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The email to us when an agency asks for early access. "Reply" answers the person who asked. */
export function accessRequest(email: string, site: string): EmailMessage {
  const [from, web] = [oneLine(email), oneLine(site)];
  return {
    to: SUPPORT_EMAIL,
    subject: `Early access: ${web}`.slice(0, 200),
    text: `${from} asked for early access.\nWebsite: ${web}\n\nReply to this email to answer them.`,
    html: emailLayout({
      preview: `${from} asked for early access.`,
      title: "Someone asked for early access",
      body: item({ first: true, tile: web, title: web, note: from }) + button(`mailto:${encodeURIComponent(from)}`, "Write to them", { color: EMAIL.blue, margin: "10px 0 0" }),
      footer: ["From the form on the landing page. Reply to this email to answer them."],
      links: [],
    }),
    replyTo: from,
  };
}
