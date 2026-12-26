import Link from "next/link";

import { Blanks } from "@/components/landing/guides/Blanks";
import { CopyButton } from "@/components/landing/guides/CopyButton";
import { FOLLOW_UPS } from "@/components/landing/guides/emails";
import { FollowUpPlan } from "@/components/landing/guides/FollowUpPlan";
import { GuidePage, Part, Pitch, Source } from "@/components/landing/guides/GuidePage";
import { ReplyDemo } from "@/components/landing/ReplyDemo";
import { FOLLOW_UP_DAYS } from "@/lib/outreach/replies";
import { blogUrl } from "@/lib/site";
import { GUIDES, guideMetadata } from "@/lib/guides";

export const metadata = guideMetadata(GUIDES.followUp);

const HUNTER = "https://hunter.io/the-state-of-cold-email";
const BELKINS = "https://belkins.io/blog/sales-follow-up-statistics";
const SMARTLEAD = "https://www.smartlead.ai/benchmarks/how-long-to-wait-for-cold-email-reply";
const FTC = "https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business";

/** The days the Email agent itself uses, so the page teaches what the app does. */
const FIRST = FOLLOW_UP_DAYS[1];
const LAST = FOLLOW_UP_DAYS[1] + FOLLOW_UP_DAYS[2];

const FAQS = [
  { q: "How long should you wait to follow up on a cold email?", a: `About three days. In Smartlead's data from more than 850 million emails, 93.9% of the replies that came had arrived within 72 hours, so by day ${FIRST} you're unlikely to be talking over someone who was about to answer.` },
  { q: "How many follow-ups should you send after a cold email?", a: "Two is a sensible limit. Hunter's study of 31 million emails found three messages in total did best, and that replies fell when people sent three or more follow-ups. After the second one, stop." },
  { q: "Should a cold email follow-up use the same subject line?", a: "Reply in the same thread and the subject stays as it is, with your first email right underneath. Don't start a new email and type “Re:” in front of it. Gmail asks senders not to do that on messages that aren't real replies." },
  { q: "What do you say in a follow-up email after no response?", a: "Add one thing you left out, in two or three sentences, and ask one question they can answer with a word or two. “Just checking in” gives them nothing new to answer." },
  { q: "Is it legal to send a cold email follow-up?", a: "In the US the same CAN-SPAM rules cover the follow-up: an honest subject, your postal address and a way to say no. In the UK you can email companies, but sole traders and some partnerships have to agree first. If someone says no, don't write again. This isn't legal advice." },
];

export default function FollowUpPage() {
  return (
    <GuidePage
      guide={GUIDES.followUp}
      kicker="For agencies writing to local businesses"
      title={<>The <span className="ln-key">cold email <span style={{ whiteSpace: "nowrap" }}>follow-up</span></span>: when to send it and what to say</>}
      answer={`Wait three days, then reply in the same thread with one thing you left out. Send a last note on day ${LAST}, and stop there. Below are the dates for your email and six templates you can copy.`}
      faqs={FAQS}
      closing={{ title: "Who still hasn’t heard back from you?", line: "Leave your email and your website. We write when your access is open." }}
    >
      <Part id="plan" title="Pick the day you sent it" intro="Two follow-ups, moved to Monday when they would land on a weekend. Fill in the marked parts before you send.">
        <FollowUpPlan days={[FIRST, LAST]} />
      </Part>

      <Part id="when" title="Why three days, and why only two">
        <div className="ln-facts">
          <div><b>93.9%</b><p>of replies had come within 72 hours of an email. If you’ve heard nothing by then, it’s fair to write again.</p><Source href={SMARTLEAD}>Smartlead, 850 million emails</Source></div>
          <div><b>6.8% <i>against</i> 3.3%</b><p>replied to three messages against one. With three or more follow-ups after the first, replies went down again.</p><Source href={HUNTER}>Hunter, 31 million emails in 2025</Source></div>
          <div><b>0.59% <i>then</i> 0.30%</b><p>replied to the first email and to the third step. Each further email brings less, and you’re writing to people who have already passed on it.</p><Source href={BELKINS}>Belkins, 7.5 million emails in 2025</Source></div>
        </div>
        <p className="ln-fine ln-note">These companies all sell cold email tools or services, and they count replies in different ways, so don’t compare one study’s rate with another’s. We wrote about <a href={blogUrl("/cold-email-and-dm-reply-rates")}>why reply rate studies disagree</a>.</p>
      </Part>

      <Part id="templates" title={<>Cold email follow-up templates for what happened <span className="ln-key">last</span></>} intro="The first two are in the plan above. These four are for people who did answer, which is where most of the work is.">
        <ul className="ln-cards">
          {FOLLOW_UPS.filter((f) => !f.step).map((f) => (
            <li key={f.id}>
              <h3>{f.name}</h3>
              <p className="ln-fine">{f.when}</p>
              <p className="ln-demo-text"><Blanks text={f.body} /></p>
              <CopyButton text={f.body} label="Copy" what={f.name} />
            </li>
          ))}
        </ul>
      </Part>

      <Part id="stop" title="When to stop">
        <div className="ln-prose">
          <p><strong>They said no.</strong> Stop at once, for good. In the US you have to honor an opt-out <Source href={FTC}>within 10 business days</Source>, and there’s no reason to take that long.</p>
          <p><strong>They said “not now”.</strong> Ask when, write the date down, and leave them alone until then. This is the most useful answer after a yes, and the easiest one to lose.</p>
          <p><strong>Your email bounced.</strong> The address doesn’t work, and a second email to it can hurt the ones you send to other people. Look for another address or move on.</p>
          <p><strong>Nothing, after two follow-ups.</strong> You can’t tell from silence what went wrong. If it happens with most people you write to, go through <a href={blogUrl("/why-cold-emails-get-ignored")}>seven reasons cold emails get ignored</a> before you change the follow-up.</p>
        </div>
      </Part>

      <Part id="track" title="The hard bit is remembering" intro="With ten businesses a day, by Friday you have fifty conversations at different stages. This is how Ferreto keeps them. Try it: answer one, or pick a date for the one that said to wait.">
        <figure className="ln-panel ln-replies ln-solo">
          <ReplyDemo />
          <figcaption>Example replies, not customer results.</figcaption>
        </figure>
      </Part>

      <Pitch title={`Follow-ups ready on day ${FIRST} and day ${LAST}, without a spreadsheet`}>
        <p>Ferreto finds local businesses that could use your agency’s work and writes the first email to each one. If they stay quiet, a short follow-up is waiting on its day for you to edit and send from your own Gmail.</p>
        <p>If they answer, a reply is drafted. If they say no, they never come up again.</p>
      </Pitch>

      <p className="ln-wrap ln-fine ln-after-pitch">Still on the first email? Start with the <Link href={GUIDES.templates.path}>cold email templates</Link>.</p>
    </GuidePage>
  );
}
