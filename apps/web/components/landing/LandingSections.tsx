import Link from "next/link";

import { blogUrl, SUPPORT_EMAIL } from "@/lib/site";

import { AccessForm } from "./AccessForm";
import { BRAND, FAQS } from "./data";
import { chapterEnd, EMAIL_FILM, POSTS_FILM, type Film as Plan } from "./film-chapters";
import { LogoMark } from "./Glyphs";
import { InboxDemo } from "./InboxDemo";
import { Scene } from "./Scene";

/** The home page's sections, in page order; pricing is on its own because it has a toggle. */

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The icon the scene points at with `<use>`. Lucide's outline (ISC). */
export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <symbol id="ln-i-mail" viewBox="0 0 24 24" {...stroke}><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m22 7-10 6L2 7" /></symbol>
    </svg>
  );
}

export function LandingNav({ user }: { user: boolean }) {
  return (
    <div className="ln-nav"><div className="ln-wrap">
      <nav className="ln-bar" aria-label="Main">
        <a className="ln-brandmark" href="#top" aria-label={`${BRAND} home`}><LogoMark size={26} />{BRAND}</a>
        <div className="ln-links">
          <a href="#how">How it works</a><a href="#posts">Posts</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href={blogUrl()}>Blog</a>
        </div>
        <div className="ln-end">
          <Link className="ln-login" href={user ? "/app" : "/login"}>{user ? "Open app" : "Log in"}</Link>
          <a className="ln-btn ln-brand" href="#early-access">Get early access</a>
        </div>
      </nav>
    </div></div>
  );
}

export function Hero() {
  return (
    <section className="ln-hero"><div className="ln-wrap">
      <p className="ln-kicker">Agency lead generation software</p>
      <h1>The <span className="ln-key">email finder</span> for agencies that writes the email too</h1>
      <p className="ln-lede">{BRAND} finds local businesses that could use your work, finds an email address for each one, and writes the cold email about something on their own site. You read it and press Send.</p>
      <div id="early-access" className="ln-ask">
        <AccessForm id="hero" />
        <p className="ln-fine">No card. We&rsquo;re setting up the first agencies one by one.</p>
      </div>
      <Film name="email" plan={EMAIL_FILM} label="Example film: Ferreto reads an agency's website, finds five businesses in a small town that fit, shows why one of them is worth writing to and writes the email. The agency presses Send, and answers come back." />
    </div></section>
  );
}

/** A CSS 3D film and its bar: play or pause, and a button for each chapter, like a video's. */
function Film({ name, plan, label }: { name: "email" | "posts"; plan: Plan; label: string }) {
  return (
    <Scene name={name} className={`ln-film ln-film-${name}`}>
      <div className="ln-stage" data-stage="" role="img" aria-label={label} />
      <div className="ln-filmbar">
        <button type="button" className="ln-pause" data-pause="" hidden aria-label="Pause"><i /></button>
        {/* Each chapter's share of the bar is its share of the film. */}
        <ol style={{ gridTemplateColumns: plan.chapters.map((c, i) => `${(chapterEnd(plan, i) - c.at).toFixed(1)}fr`).join(" ") }}>
          {plan.chapters.map((c) => <li key={c.name}><button type="button" data-chapter=""><span>{c.name}</span></button></li>)}
        </ol>
      </div>
    </Scene>
  );
}

/** Agency benchmarks 2026, 494 agency people: "acquiring new clients" has led the challenges since 2022. Read 2026-12-26. */
const SURVEY = "https://agencyanalytics.com/agency-benchmarks-2026";

const STEPS = [
  { t: "Paste your website", d: "Ferreto works out what you sell and who buys it. You pick the towns, states or countries to look in, across the US and the UK." },
  { t: "Read what the AI email writer wrote", d: "Each business comes with what they do, why it’s worth writing to them, and an email. Change any word, or ask for another version." },
  { t: "Press Send", d: "It goes out from your own Gmail. If they stay quiet, a follow-up is ready on day 3 and day 7. If they answer, so is a draft reply." },
];

export function HowSection() {
  return (
    <section id="how" aria-labelledby="how-title"><div className="ln-wrap">
      <div className="ln-head">
        <h2 id="how-title">Your morning starts with <span className="ln-key">cold emails to read</span>, not a list to build</h2>
        <p className="ln-lede">Agencies have named getting new clients as their biggest challenge every year since 2022, in <a href={SURVEY} rel="noreferrer" target="_blank">AgencyAnalytics&rsquo; survey</a>. {BRAND} does the looking and the first draft. Try it: pick what you sell, open a business and press Send.</p>
      </div>
      <InboxDemo />
      <p className="ln-fine ln-under">Example. The businesses and emails are made up.</p>
      <ol className="ln-steps">
        {STEPS.map((s) => <li key={s.t}><h3>{s.t}</h3><p>{s.d}</p></li>)}
      </ol>
    </div></section>
  );
}

/** What happens after Send, which is why an agency stays: an example of the Replies tab, and the rules every email keeps. */
const AFTER = [
  { who: "Harbor Family Dental", said: "Can you send two examples?", now: "Reply drafted", tone: "ln-hot" },
  { who: "Summit HVAC", said: "Busy season. Try me in the spring.", now: "Back on March 24", tone: "" },
  { who: "Oakline Kitchens", said: "Signed for the design visit page.", now: "Won", tone: "ln-won" },
  { who: "Stonebridge Law", said: "No thanks.", now: "Never written to again", tone: "" },
];

/** The five Post agents: marketing for the agency itself, in the same plan. */
export function PostsSection() {
  return (
    <section id="posts" aria-labelledby="posts-title"><div className="ln-wrap">
      <div className="ln-head">
        <h2 id="posts-title">A <span className="ln-key">social media scheduler</span> with the posts already written</h2>
        <p className="ln-lede">Five more agents write for your agency&rsquo;s own accounts: one idea, a different post for each network. You approve them, and LinkedIn, X, Threads and Facebook go out at your hours. Reddit posts are yours to paste.</p>
      </div>
      <Film name="posts" plan={POSTS_FILM} label="Example film: one idea becomes an X post, a LinkedIn post, a Threads post, a Facebook post and a Reddit post. The agency approves each one, and they fill the week." />
      <p className="ln-fine ln-under">Example posts from a made-up agency.</p>
    </div></section>
  );
}

export function AfterSection() {
  return (
    <section id="replies" aria-labelledby="after-title"><div className="ln-wrap ln-after">
      <div className="ln-head">
        <h2 id="after-title">The <span className="ln-key">cold email <span style={{ whiteSpace: "nowrap" }}>follow-up</span></span> you&rsquo;d forget, ready on its day</h2>
        <p className="ln-lede">If they stay quiet, a follow-up is written for day 3 and day 7. Someone who says &ldquo;try me in the spring&rdquo; returns to the top of your list on the day you choose, with the whole conversation. Someone who says no is left alone for good.</p>
        <p className="ln-lede">You get an email the moment a business writes back, so you can answer the same day.</p>
      </div>
      <figure className="ln-panel ln-replies">
        <ul>
          {AFTER.map((r) => <li key={r.who}><b>{r.who}</b><span>{r.said}</span><em className={r.tone || undefined}>{r.now}</em></li>)}
        </ul>
        <figcaption>Example replies, not customer results.</figcaption>
      </figure>
    </div></section>
  );
}

export function FaqSection() {
  return (
    <section id="faq" aria-labelledby="faq-title" style={{ paddingTop: 0 }}><div className="ln-wrap ln-faq">
      <h2 id="faq-title">Questions</h2>
      <div>
        {FAQS.map((f, i) => <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>)}
      </div>
    </div></section>
  );
}

/**
 * The closing band and the footer in one dark block. The four legal links and the support email are a Creem review
 * requirement: always visible while logged out, in a <footer> outside <main> so it is the page's contentinfo landmark.
 */
export function ClosingFooter() {
  return (
    <div className="ln-night">
      <section aria-labelledby="closing-title" style={{ paddingBottom: 0 }}><div className="ln-wrap">
        <div className="ln-top">
          <h2 id="closing-title">Who would you write to tomorrow?</h2>
          <p className="ln-lede">Leave your email and your website. We write when your access is open.</p>
          <AccessForm id="closing" />
        </div>
      </div></section>
      <div className="ln-wrap">
        <footer>
          <span>© {new Date().getFullYear()} {BRAND}</span>
          <nav aria-label="Footer">
            <a href="#pricing">Pricing</a>
            <a href={blogUrl()}>Blog</a>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href="/refund">Refunds</a>
            <a href="/acceptable-use">Acceptable Use</a>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </nav>
          <p className="ln-legal">{BRAND} is independent software and is not affiliated with or endorsed by any social network it works with.</p>
        </footer>
      </div>
    </div>
  );
}
