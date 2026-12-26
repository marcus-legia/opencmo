import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage } from "@/components/marketing/LegalPage";
import { SUPPORT_EMAIL } from "@/lib/site";

export const metadata: Metadata = { title: "Terms of Service", alternates: { canonical: "/terms" } };

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={<p>These terms govern your use of Ferreto (“Ferreto”, “we”, “us”), a software product at ferreto.io operated by Le Trung Thanh, an individual (on X: <a href="https://x.com/marcus_legia">@marcus_legia</a>). By creating an account or using Ferreto you agree to them. If you use Ferreto for a company, you accept these terms on its behalf.</p>}
      sections={[
        {
          heading: "1. What Ferreto is",
          body: (
            <>
              <p>Ferreto is software. It reads the website you give it, finds businesses and public conversations that fit what you sell, and drafts emails, replies, direct messages and posts for you. It is not an agency and does not provide human marketing or sales services.</p>
              <p>Ferreto does not reply to, message or email anyone on its own. You send replies, messages and emails yourself, from your own accounts. Posts are published only to accounts you have connected yourself, and only after you approve them or, if you turn on autopilot for a platform, at the time shown on a post you left untouched. You can turn autopilot off at any time.</p>
            </>
          ),
        },
        {
          heading: "2. Your account",
          body: <p>You must be at least 18 years old and give accurate information. You are responsible for activity under your account and for keeping the account you sign in with secure. Tell us at {SUPPORT_EMAIL} if you believe your account was used without permission. You can delete your account at any time in Settings › Account. Accounts that never add credits are deleted, with all their content, 30 days after sign-up.</p>,
        },
        {
          heading: "3. Your content and your rights",
          body: (
            <>
              <p>You keep all rights to the content you give Ferreto (“Your Content”) and to the drafts Ferreto creates for you. You give us a limited licence to process Your Content only to provide the service to you.</p>
              <p>You confirm that you own Your Content or have permission to use it. Do not upload content you do not have rights to.</p>
            </>
          ),
        },
        {
          heading: "4. Public conversations and community rules",
          body: <p>Ferreto shows you publicly available posts and suggests how to reply. Those posts belong to their authors and platforms. When you reply, you do so as yourself and must follow each community’s rules, including rules about mentioning your own product. Ferreto points out the rules it can read, but you remain responsible for what you post. When you send a direct message or an email Ferreto drafted, you are the sender: you must follow the laws that apply to it, such as anti-spam and data protection laws, and stop contacting anyone who asks you to.</p>,
        },
        {
          heading: "5. Emails to businesses Ferreto finds",
          body: (
            <>
              <p>Ferreto can find businesses that may need what you sell and draft a first email to each. Their names and email addresses come from public sources, such as business websites and public posts. Ferreto is a tool: you choose whom to email, you send every email yourself from your own mailbox, and you are responsible for what it says, how many you send and who receives them. Ferreto does not sell lists of people or email addresses.</p>
              <p>You must follow the email laws where you and your recipients are, such as CAN-SPAM, GDPR, PECR and CASL, including saying who you are and honoring every request to stop. Ferreto adds an unsubscribe option to the first emails and follow-ups you send through it and stops suggesting anyone who said no, unsubscribed or whose address bounced, but you remain responsible for respecting those requests. You may not use Ferreto for spam, fraud, harassment or to impersonate anyone; we may suspend accounts that do.</p>
            </>
          ),
        },
        {
          heading: "6. Acceptable use",
          body: <p>You must follow our <Link href="/acceptable-use">Acceptable Use Policy</Link> and the rules of every platform you use. We may suspend or remove content or accounts that break it.</p>,
        },
        {
          heading: "7. AI output",
          body: <p>Drafts are generated with AI and can be wrong or incomplete. Review every draft before you post or approve it; you are responsible for what you publish.</p>,
        },
        {
          heading: "8. Credits and payment",
          body: (
            <>
              <p>Until you add credits, your account is in demo mode: Ferreto reads your website once and shows you the result, and you can read all of it but not use it.</p>
              <p>You use Ferreto with credits, which you add in one-time payments. There is no subscription and nothing renews. One credit costs one US dollar, before tax. Each piece of work has a price in credits, shown on the Billing page; connected accounts use credits each day they stay connected. Prices may change, and a change never applies to work already done. Credits do not expire, cannot be exchanged for cash outside our Refund Policy, and cannot be transferred.</p>
              <p>When your credits run out, new work stops and connected accounts are disconnected until you add more. Your content stays, and posts already scheduled wait for you to connect the account again.</p>
              <p>Payments are processed by our payment provider acting as merchant of record, which also handles sales tax and invoices. Refunds follow our <Link href="/refund">Refund Policy</Link>.</p>
            </>
          ),
        },
        {
          heading: "9. Third-party services",
          body: <p>Ferreto works with third-party services such as social networks, data providers and AI model providers. Their availability can change, and your use of them is governed by their own terms. Ferreto is independent and not affiliated with or endorsed by any social network it works with.</p>,
        },
        {
          heading: "10. Changes and termination",
          body: <p>We may change Ferreto or these terms; we will tell you about material changes by email or in the app. You may stop using Ferreto at any time. We may suspend accounts that break these terms or put other users or platforms at risk.</p>,
        },
        {
          heading: "11. Disclaimers and liability",
          body: <p>Ferreto is provided “as is”. We do not guarantee any particular result, such as replies, customers, reach or sales. To the extent permitted by law, our total liability is limited to the amount you paid us in the 12 months before the claim.</p>,
        },
        {
          heading: "12. Contact",
          body: <p>Questions about these terms: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>,
        },
      ]}
    />
  );
}
