import Link from "next/link";

import { GuidePage, Part, Pitch, Source } from "@/components/landing/guides/GuidePage";
import { InboxDemo } from "@/components/landing/InboxDemo";
import { priceText } from "@/lib/billing/credits";
import { DEFAULT_SETTINGS } from "@/lib/outreach/view";
import { priceList, topUpsOnSale } from "@/lib/billing-catalog";
import { GUIDES, guideMetadata } from "@/lib/guides";

export const metadata = guideMetadata(GUIDES.writer);
/** Prices come from the database; an hour is as old as they get. */
export const revalidate = 3600;

const HUNTER = "https://hunter.io/the-state-of-cold-email";

const faqs = (from?: number) => [
  { q: "What does an AI email writer do?", a: "It writes an email from what you give it. Most ask you for a prompt, so the result is only as specific as what you typed. Ferreto starts from two websites instead, yours and the business's, and writes a first cold email about something it read on theirs." },
  { q: "Is this a free AI email writer?", a: `No.${from ? ` You add credits when you need them, starting with $${from}, and there's no subscription.` : " You add credits when you need them, and there's no subscription."} If you'd rather write your own, our cold email templates are free to copy.` },
  { q: "Can people tell an AI wrote it?", a: "Sometimes, mostly when it's vague or too polished. That's why each email is short, plain and about one thing on their site, and why you read it before it goes. Changing one sentence so it sounds like you is worth the ten seconds." },
  { q: "Does it get things wrong?", a: "It can. It may misread a page, or the business may have changed something since. Each email shows why it was written to that business, so you can check the detail before you send. Nothing goes out until you press Send." },
  { q: "Does it write replies and follow-ups too?", a: "Yes. Two short follow-ups are ready on day 3 and day 7 if they stay quiet. When someone answers, Ferreto drafts a reply, and where it doesn't know something, like your price, it leaves a marked blank for you." },
  { q: "Can I use it for newsletters or other emails?", a: "No. It writes cold emails to local businesses, the follow-ups, and the answers to people who write back. It's made for small agencies in the US and the UK that sell websites, ads or SEO." },
];

export default async function AiEmailWriterPage() {
  const [topUps, prices] = await Promise.all([topUpsOnSale(), priceList()]);
  const agent = prices.find((p) => p.kind === "email_agent_day");
  return (
    <GuidePage
      guide={GUIDES.writer}
      kicker="For agencies that sell websites, ads or SEO"
      title={<>The <span className="ln-key">AI email writer</span> that reads their website first</>}
      answer="Ferreto reads a local business’s website, finds something your agency could help with, and writes a short cold email about it. You read it, change what you like, and send it from your own Gmail."
      faqs={faqs(topUps[0]?.dollars)}
      closing={{ title: "See one written about a business near you", line: "Leave your email and your website. We write when your access is open." }}
    >
      <Part id="try" title="Read a few" intro="Pick what your agency sells and open a business. Each email starts from something on that business’s own site.">
        <InboxDemo />
        <p className="ln-fine ln-under">Example. The businesses and emails are made up.</p>
      </Part>

      <Part id="difference" title={<>Same agency, same dentist, <span className="ln-key">two emails</span></>} intro="The first is the kind you get from a one-line prompt. The second starts from the dentist’s website.">
        <div className="ln-versus">
          <figure>
            <figcaption>From a prompt</figcaption>
            <p className="ln-demo-subject">Elevate your online presence</p>
            <p className="ln-demo-text">{"Dear Business Owner,\n\nIn today’s digital world, a strong website is essential. We are a full-service agency offering design, SEO, branding and more.\n\nWe have helped many businesses like yours grow. Would you be available for a 30-minute call this week to discuss how we can help you achieve your goals?"}</p>
          </figure>
          <figure data-ours="">
            <figcaption>From their website</figcaption>
            <p className="ln-demo-subject">Your Round Rock clinic page</p>
            <p className="ln-demo-text">{"Hi there,\n\nYour site lists the new Round Rock clinic in the footer, but it has no page of its own, so there’s no way to book there without calling.\n\nI build websites for dental clinics. For a practice with two locations that means a page for each one, with online booking on both.\n\nWould it help if I sketched what the Round Rock page could look like?"}</p>
          </figure>
        </div>
        <p className="ln-fine ln-note">Both are examples written for this page. In <Source href={HUNTER}>Hunter’s 2026 report</Source>, 69% of US decision makers said it bothers them when AI wrote an email, unless it feels genuinely human.</p>
      </Part>

      <Part id="rules" title="What it writes, and what it leaves out">
        <div className="ln-two">
          <div>
            <h3 className="ln-h3">In every first email</h3>
            <ul className="ln-incl">
              <li>One true thing from their website, first</li>
              <li>What your agency does for a business like theirs</li>
              <li>One question they can answer in a line</li>
              <li>50 to 110 words, with a subject of 2 to 6</li>
              <li>Your signature, your address and a way to say no</li>
            </ul>
          </div>
          <div>
            <h3 className="ln-h3">Left out on purpose</h3>
            <ul className="ln-incl ln-out">
              <li>Links, attachments and calendar invites</li>
              <li>Compliments nobody believes</li>
              <li>“Do you have 15 minutes this week?”</li>
              <li>Client names or results you never gave it</li>
              <li>A second email to anyone who said no</li>
            </ul>
          </div>
        </div>
      </Part>

      <Part id="you" title="What stays with you">
        <div className="ln-prose">
          <p><strong>Reading each one.</strong> The writer works from what a website says, and websites are sometimes out of date. You’ll catch things it can’t.</p>
          <p><strong>Pressing Send.</strong> One email at a time, from your own Gmail. There’s no setting that sends them for you.</p>
          <p><strong>The conversation.</strong> You get an email the moment a business writes back. A reply is drafted, and it’s yours to change or throw away.</p>
        </div>
      </Part>

      <Pitch title="It finds the businesses as well">
        <p>You choose the towns, states or countries. Ferreto looks there for businesses that could use your work, checks an email address for each one, and has the emails written by morning.</p>
        {agent ? <p>A full day of the Email agent, up to {DEFAULT_SETTINGS.perDay} first emails, is {priceText(agent.price)} credits, and 1 credit is $1. <Link href="/#pricing">See what a month comes to</Link>.</p> : null}
      </Pitch>

      <p className="ln-wrap ln-fine ln-after-pitch">Prefer to write them yourself? Take the <Link href={GUIDES.templates.path}>cold email templates</Link>, blank or filled in.</p>
    </GuidePage>
  );
}
