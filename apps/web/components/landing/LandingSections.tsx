import Link from "next/link";

import { blogUrl, SUPPORT_EMAIL } from "@/lib/site";

import { AGENTS, BRAND, FAQS, HOURS, POST_PICKS } from "./data";
import { LogoMark } from "./Glyphs";
import { SOCIAL, type SocialKey } from "./icons";
import { Scene } from "./Scene";

/** The home page's sections, in page order; pricing is on its own because it has a toggle. */

function Tile({ k }: { k: SocialKey | "email" }) {
  if (k === "email") {
    return <span className="ln-tile ln-t-mail" aria-hidden="true"><svg className="ln-stroke"><use href="#ln-i-mail" /></svg></span>;
  }
  return (
    <span className="ln-tile" aria-hidden="true" style={{ background: SOCIAL[k].color }}>
      <svg viewBox="0 0 24 24"><path d={SOCIAL[k].d} /></svg>
    </span>
  );
}

/** `site` travels through login (LoginForm → auth/callback) into the app, which reads the website. */
function SiteForm({ id, action }: { id: string; action: string }) {
  return (
    <form action={action} className="ln-pill">
      <label htmlFor={id} className="ln-sr">Your website</label>
      <input id={id} name="site" type="text" inputMode="url" autoComplete="url" required placeholder="yourcompany.com" />
      <button type="submit">Start with your website</button>
    </form>
  );
}

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The icons the scenes and the tiles point at with `<use>`. Outlines are Lucide's (ISC). */
export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <symbol id="ln-i-mail" viewBox="0 0 24 24" {...stroke}><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m22 7-10 6L2 7" /></symbol>
      <symbol id="ln-i-heart" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21C5 15.5 2 12.2 2 8.4A5.4 5.4 0 0 1 12 5.6a5.4 5.4 0 0 1 10 2.8C22 12.2 19 15.5 12 21z" /></symbol>
      <symbol id="ln-i-thumb" viewBox="0 0 24 24" fill="currentColor"><path d="M2 10h4v11H2zM8 10l4-8c1.7 0 3 1.3 3 3v4h5.2a2 2 0 0 1 2 2.3l-1.3 8a2 2 0 0 1-2 1.7H8z" /></symbol>
      <symbol id="ln-i-up" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 2.5 12.5H8V22h8v-9.5h5.5z" /></symbol>
      <symbol id="ln-i-chat" viewBox="0 0 24 24" {...stroke}><path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 21l2-5.5A8.5 8.5 0 1 1 21 11.5z" /></symbol>
      <symbol id="ln-i-rt" viewBox="0 0 24 24" {...stroke}><path d="m17 2 4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></symbol>
      <symbol id="ln-i-share" viewBox="0 0 24 24" {...stroke}><path d="m22 2-7 20-4-9-9-4zM22 2 11 13" /></symbol>
    </svg>
  );
}

export function LandingNav({ user }: { user: boolean }) {
  return (
    <div className="ln-nav"><div className="ln-wrap">
      <nav className="ln-bar" aria-label="Main">
        <a className="ln-brandmark" href="#top" aria-label={`${BRAND} home`}><LogoMark size={26} />{BRAND}</a>
        <div className="ln-links">
          <a href="#email">Cold email</a><a href="#posts">Posts</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href={blogUrl()}>Blog</a>
        </div>
        <div className="ln-end">
          <Link className="ln-login" href={user ? "/app" : "/login"}>{user ? "Open app" : "Log in"}</Link>
          <a className="ln-btn ln-brand" href="#pricing">Start free trial</a>
        </div>
      </nav>
    </div></div>
  );
}

/**
 * The kicker carries the keyword with the most searches for this page, "all-in-one sales and marketing platform for
 * B2B SaaS" (DataForSEO, 2026-12-02); the H1 is the promise.
 */
export function Hero({ action }: { action: string }) {
  return (
    <section className="ln-hero"><div className="ln-wrap">
      <p className="ln-kicker">All-in-one sales and marketing platform for B2B SaaS</p>
      <h1><span className="ln-key">AI marketing agents</span> that handle half your sales and marketing</h1>
      <p className="ln-lede">One agent finds buyers and writes the cold email. Five write your posts. You check, hit send, and go back to building.</p>
      <SiteForm id="hero-site" action={action} />
      <p className="ln-fine">3 days free. $0 today.</p>
      <Scene name="night" className="ln-shift">
        <div className="ln-stage" data-stage="">
          <div className="ln-stars" data-stars="" /><div className="ln-dawn" data-dawn="" />
          <div className="ln-hud"><span className="ln-clock" data-clock="" aria-hidden="true">08:15</span><button type="button" className="ln-pause" data-pause="" hidden>Pause</button></div>
          <div className="ln-cam" data-cam="" role="img" aria-label="Six small robots work at their desks through the night and send their drafts to your laptop, which opens in the morning." />
        </div>
        <ul className="ln-crew" data-crew="" aria-label="The six agents, with an example night">
          {AGENTS.map((a) => <li key={a.k}><Tile k={a.k} /><b>{a.name}</b><small>{a.night}</small></li>)}
        </ul>
      </Scene>
    </div></section>
  );
}

export function EmailSection() {
  return (
    <section id="email" aria-labelledby="email-title"><div className="ln-wrap">
      <div className="ln-head">
        <h2 id="email-title">An <span className="ln-key">email finder</span> that writes the cold email too</h2>
        <p className="ln-lede">Your AI sales agent looks for companies with a reason to buy, finds who decides, and checks their address. Then it writes the first email and the follow-ups. You send each one from your own Gmail or Outlook.</p>
      </div>
      <Scene name="mail" className="ln-shift ln-scene">
        <div className="ln-stage ln-mailstage" data-stage="">
          <div className="ln-hud"><span className="ln-story" data-step="">Example inbox</span><button type="button" className="ln-pause" data-pause="" hidden>Pause</button></div>
          <div className="ln-cam" data-cam="" role="img" aria-label="Example: a radar scans companies and picks out the ones with a reason to buy. Then a list of five people, each email address checked, next to a cold email being written to the first one. You press send." />
        </div>
      </Scene>
    </div></section>
  );
}

export function PostsSection() {
  return (
    <section id="posts" aria-labelledby="posts-title"><div className="ln-wrap">
      <div className="ln-head">
        <h2 id="posts-title">A <span className="ln-key">social media scheduler</span> with the posts already written</h2>
        <p className="ln-lede">One story a day, written for each channel. Approve the batch and it goes out at your hours. Reddit posts are yours to paste.</p>
      </div>
      <Scene name="posts" className="ln-shift ln-scene">
        <div className="ln-stage ln-poststage" data-stage="">
          <div className="ln-hud"><span className="ln-story">Today&rsquo;s story: we killed our free plan</span><button type="button" className="ln-pause" data-pause="" hidden>Pause</button></div>
          <div className="ln-cam" data-cam="" role="img" aria-label="Example: the same story as an X post, a LinkedIn post, a Threads post, a Facebook post and a Reddit post." />
        </div>
        <div className="ln-picks" data-picks="" role="group" aria-label="Show the post for">
          {POST_PICKS.map((p) => <button key={p.k} type="button"><Tile k={p.k} /><span>{p.name}</span><small>{p.when}</small></button>)}
        </div>
      </Scene>
      <p className="ln-fine ln-under">Example posts with made-up numbers, not customer results.</p>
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
export function ClosingFooter({ action }: { action: string }) {
  return (
    <div className="ln-night">
      <section aria-labelledby="closing-title" style={{ paddingBottom: 0 }}><div className="ln-wrap">
        <div className="ln-top">
          <h2 id="closing-title">Hire the night shift</h2>
          <p className="ln-lede">Drop your website. Your agents start tonight.</p>
          <SiteForm id="cta-site" action={action} />
        </div>
        <ul className="ln-hours" aria-label="Example night">
          {HOURS.map((h) => <li key={h.at}><b>{h.at}</b>{h.what}</li>)}
        </ul>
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
