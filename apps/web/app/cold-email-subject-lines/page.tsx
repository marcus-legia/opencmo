import Link from "next/link";

import { CopyButton } from "@/components/landing/guides/CopyButton";
import { SUBJECTS } from "@/components/landing/guides/emails";
import { GuidePage, Part, Pitch, Source } from "@/components/landing/guides/GuidePage";
import { SubjectChecker } from "@/components/landing/guides/SubjectChecker";
import { WORDS } from "@/components/landing/guides/subject-rules";
import { GUIDES, guideMetadata } from "@/lib/guides";

export const metadata = guideMetadata(GUIDES.subjects);

const HUNTER = "https://hunter.io/the-state-of-cold-email";
const GONG = "https://www.gong.io/resources/labs/does-cold-email-even-work-any-more-heres-what-the-data-says/";
const BELKINS = "https://belkins.io/blog/b2b-cold-email-subject-line-statistics";
const GMAIL = "https://support.google.com/mail/answer/15256272";
const FTC = "https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business";

const FAQS = [
  { q: "What is a good subject line for a cold email?", a: `One that says what the email is about, in ${WORDS.min} to ${WORDS.max} words, and names something of theirs: “Your Round Rock clinic page” or “The quote form on your site”. If the same line could go to a hundred other businesses, make it more specific.` },
  { q: "How long should a cold email subject line be?", a: `Between ${WORDS.min} and ${WORDS.max} words. Belkins found the most opens at 2 to 4 words, and Hunter found the most replies at 5 to 6. A short line also has a better chance of showing in full on a phone.` },
  { q: "Should I put their name in the subject line?", a: "Their business, page or town works better for a small agency, because it shows you looked. Personalized subject lines were opened more in Belkins' 2024 data, 46% against 35%, but a first name on its own is the easiest thing for any tool to fill in." },
  { q: "Is “quick question” a good cold email subject line?", a: "No. In Hunter's data it got a 2.5% reply rate, against 2.9% for other subject lines, and it was opened less too. It tells the reader nothing about the question." },
  { q: "Can I use “Re:” to make it look like a reply?", a: "No. Gmail asks senders not to put “Re:” or “Fwd:” on messages that aren't replies or forwards, and US law bans subject lines that mislead people about what's inside. It also gives them a reason to distrust the first thing you say." },
];

export default function SubjectLinesPage() {
  return (
    <GuidePage
      guide={GUIDES.subjects}
      kicker="For agencies writing to local businesses"
      title={<><span className="ln-key">Cold email subject lines</span> a busy owner will open</>}
      answer={`Use ${WORDS.min} to ${WORDS.max} plain words that name something of theirs: a page, a shop, an offer. Check yours here, or start from one of the 24 below.`}
      faqs={FAQS}
      closing={{ title: "What would you write to them about?", line: "Leave your email and your website. We write when your access is open." }}
    >
      <Part id="check" title="Check your subject line" intro="It looks for the things that make a cold email easy to skip. It can’t tell you an open rate, and neither can any other checker.">
        <SubjectChecker />
      </Part>

      <Part id="examples" title={<>24 cold email subject lines <span className="ln-key">to start from</span></>} intro="Swap in their page, town or service. All 24 pass the checker.">
        <ul className="ln-cards ln-lines">
          {SUBJECTS.map((s) => (
            <li key={s.name}>
              <h3>{s.name}</h3>
              <p className="ln-fine">{s.when}</p>
              <ul>{s.lines.map((line) => <li key={line}><span>{line}</span><CopyButton text={line} label="Copy" what={line} /></li>)}</ul>
            </li>
          ))}
        </ul>
      </Part>

      <Part id="studies" title="What three studies say, and where they disagree" intro="They measured different things on different senders. Where they agree, follow them. Where they don’t, let the email decide.">
        <div className="ln-table"><table>
          <thead><tr><th scope="col">Question</th><th scope="col"><Source href={BELKINS}>Belkins</Source><small>5.5 million emails, 2024</small></th><th scope="col"><Source href={HUNTER}>Hunter</Source><small>31 million emails, 2025</small></th><th scope="col"><Source href={GONG}>Gong</Source><small>25 million+ emails</small></th></tr></thead>
          <tbody>
            <tr><th scope="row">Length</th><td>2 to 4 words, most opens (46%)</td><td>5 to 6 words, most replies</td><td>Short, down to one word</td></tr>
            <tr><th scope="row">Something of theirs in it</th><td>46% opened, 35% without</td><td>Two details beat one: 40.2% against 35.4% opened</td><td>Not covered</td></tr>
            <tr><th scope="row">A question</th><td>Among the best opened</td><td>“Quick question” does worse</td><td>Avoid them</td></tr>
            <tr><th scope="row">Numbers and buzzwords</th><td>Numbers made no real difference</td><td>Not covered</td><td>Up to 17.9% fewer opens</td></tr>
          </tbody>
        </table></div>
        <p className="ln-fine ln-note">All three sell outreach tools or services. Be careful with open rates in general: to count opens you have to track them, and Hunter found emails with tracking got fewer replies, 4.4% against 7.4%.</p>
      </Part>

      <Part id="avoid" title="Four kinds to leave out">
        <div className="ln-prose">
          <p><strong>Fake replies.</strong> “Re: our call” when there was no call. <Source href={GMAIL}>Gmail tells senders not to</Source>, and in the US a <Source href={FTC}>deceptive subject line</Source> breaks the law.</p>
          <p><strong>Pressure.</strong> “Last chance”, “act now”. You’ve never spoken, so there’s nothing to run out of.</p>
          <p><strong>Your pitch.</strong> “Boost your website traffic” is about what you sell. They haven’t agreed to buy anything yet.</p>
          <p><strong>Anything the email doesn’t deliver.</strong> If the subject says “The quote form on your site”, the first sentence should be about the quote form.</p>
        </div>
      </Part>

      <Pitch title="Every email comes with its subject line written">
        <p>Ferreto reads a local business’s website and writes the whole cold email, with a subject of 2 to 6 plain words about something on that site. Change it if you have a better one, then send it from your own Gmail.</p>
      </Pitch>

      <p className="ln-wrap ln-fine ln-after-pitch">Got the subject? Here are nine <Link href={GUIDES.templates.path}>cold email templates</Link> to put under it.</p>
    </GuidePage>
  );
}
