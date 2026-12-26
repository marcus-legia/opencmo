import Link from "next/link";

import { GuidePage, Part, Pitch, Source } from "@/components/landing/guides/GuidePage";
import { TemplatePicker } from "@/components/landing/guides/TemplatePicker";
import { GUIDES, guideMetadata } from "@/lib/guides";

export const metadata = guideMetadata(GUIDES.templates);

const HUNTER = "https://hunter.io/the-state-of-cold-email";
const GONG = "https://www.gong.io/resources/labs/does-cold-email-even-work-any-more-heres-what-the-data-says/";
const FTC = "https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business";
const ICO = "https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/";

const FAQS = [
  { q: "What is a good cold email format?", a: "Four parts, in this order: one true detail about their business, what you do for businesses like theirs, what you'd do first, and one question that's easy to answer. Under that go your name, your agency, your postal address and a line telling them how to say no." },
  { q: "How long should a cold email be?", a: "Under 100 words. Gong looked at more than 25 million cold emails and puts the ideal at 100 words or fewer, with the most replies going to emails of three or four sentences. Every template on this page fits under 100 words." },
  { q: "Can I send the same cold email template to everyone?", a: "You can, and it shows. In Hunter's survey 48% of decision makers complained about generic, impersonal messages. Keep the frame of the template and change the first two sentences for each business. If you can't fill in the blanks, that business probably isn't one to write to." },
  { q: "Should I put a link or my portfolio in the first email?", a: "We leave it out. A first email from a stranger is easier to trust without a link, and “want to see two examples?” gives them something to answer. Send the link when they say yes." },
  { q: "Do cold emails need a postal address?", a: "In the US, yes. CAN-SPAM asks for a valid postal address and a way to opt out, and it covers email to businesses too. A PO box you've registered counts. In the UK, say who you are and give a contact address. This isn't legal advice." },
];

export default function TemplatesPage() {
  return (
    <GuidePage
      guide={GUIDES.templates}
      kicker="For agencies that sell websites, ads or SEO"
      title={<><span className="ln-key">Cold email templates</span> that start with their business, not yours</>}
      answer="Nine emails to local businesses, each built on one thing you can see on their website. Copy one blank, or switch to the filled-in version to see how it reads."
      faqs={FAQS}
      closing={{ title: "Which business would you write to first?", line: "Leave your email and your website. We write when your access is open." }}
    >
      <Part id="templates" title="Pick what you sell">
        <TemplatePicker />
        <p className="ln-fine ln-note">The businesses in the filled-in versions are made up. Every template needs the four lines from <a href="#sign">“What goes under it”</a> before you send it.</p>
      </Part>

      <Part id="format" title="The cold email format they all share" intro="Take one apart and you can write your own.">
        <ol className="ln-anatomy">
          <li><p className="ln-demo-text">You cover eight towns, and they share one page with a line each.</p><div><h3>One true detail</h3><p>Something on their site that you could only know by reading it. It shows the email was meant for them.</p></div></li>
          <li><p className="ln-demo-text">I do SEO for plumbers.</p><div><h3>What you do, for whom</h3><p>One short sentence, naming their trade. Your awards, team and years in business can wait.</p></div></li>
          <li><p className="ln-demo-text">I’d write a proper page for each town, with jobs you’ve done there.</p><div><h3>What you’d do first</h3><p>A real first step they could picture. It’s also the part that proves you know the work.</p></div></li>
          <li><p className="ln-demo-text">Which town would you pick first?</p><div><h3>One easy question</h3><p>They can answer it with one word from their phone. “Do you have 30 minutes on Thursday?” asks for much more.</p></div></li>
        </ol>
      </Part>

      <Part id="sign" title="What goes under it">
        <div className="ln-two">
          <div className="ln-letterhead">
            <p className="ln-demo-sign">{"Sam Reyes\nReyes Web Studio\nPO Box 12, Austin, TX 78701\nIf this isn’t relevant, just reply “no” and I won’t write again."}</p>
          </div>
          <div className="ln-prose">
            <p>Your name, your agency, a postal address and a way to say no. In the US these aren’t optional: <Source href={FTC}>CAN-SPAM</Source> asks for the address and the opt-out, and makes no exception for email between businesses.</p>
            <p>In the UK you can email a company that hasn’t asked. Sole traders and some partnerships <Source href={ICO}>have to agree first</Source>, and if you can’t tell which one you’re writing to, the regulator says to treat them as an individual.</p>
          </div>
        </div>
      </Part>

      <Part id="before" title="Three checks before you press Send">
        <div className="ln-facts">
          <div><b>Is the detail still true?</b><p>Open their site again. If they fixed the page last week, your first sentence is wrong and the rest won’t be read.</p></div>
          <div><b>Is it under 100 words?</b><p>Cut your own story first.</p><Source href={GONG}>Gong puts the ideal at 100 or fewer</Source></div>
          <div><b>Would it make sense to anyone else?</b><p>If yes, it’s too general. 61% of decision makers ignore emails that aren’t relevant to them.</p><Source href={HUNTER}>Hunter, 2026 report</Source></div>
        </div>
      </Part>

      <Pitch title="Or have the blanks filled in for you">
        <p>Ferreto looks for local businesses that could use your work, reads each one’s website and writes the email, first sentence included. You read it, change what you like and send it from your own Gmail.</p>
        <p>It won’t send anything without your signature and address.</p>
      </Pitch>

      <p className="ln-wrap ln-fine ln-after-pitch">Need a subject to go with it? See the <Link href={GUIDES.subjects.path}>cold email subject lines</Link>. No answer yet? Here’s the <Link href={GUIDES.followUp.path}>follow-up</Link>.</p>
    </GuidePage>
  );
}
