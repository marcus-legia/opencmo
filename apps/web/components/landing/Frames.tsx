import type { Beat } from "./data";
import { BEATS, FIT, PAINS, PROMISES, SALES_SOURCES } from "./data";
import { LineIcon, SocialTile } from "./Glyphs";
import { LUCIDE } from "./icons";

/**
 * The landing's other sections as frames (owner, 2026-12-01, after Postiz): the product under the hero, the story as
 * four numbered frames, the pains as posts and the promises in one dark frame. The words are the ones in `data.ts`;
 * only the layout changed. Everything drawn in the product frame is an example.
 */

/** A beat's text with its `*keyword*` drawn in blue; the asterisks never reach the page. */
function keyed(text: string) {
  return text.split(/(\*[^*]+\*)/).map((part, i) =>
    part.startsWith("*") ? <span key={i} className="lv-key">{part.slice(1, -1)}</span> : part,
  );
}

/** The four platforms under the hero's form. */
export function HeroSources() {
  return (
    <ul className="lv-chips lv-hero-sources" aria-label="Searches Reddit, Hacker News, Threads and Facebook groups">
      {SALES_SOURCES.map((k) => (
        <li key={k}><SocialTile k={k} size={30} radius={4} /></li>
      ))}
    </ul>
  );
}

/** The product under the hero: a week's threads on the left, the one picked on the right with its quote and reply idea. */
export function HeroFrame() {
  const threads = [
    { k: "reddit" as const, where: "r/SaaS · 2h", title: "Built the app. Where are the first 100 users?", score: 91 },
    { k: "ycombinator" as const, where: "Hacker News · 5h", title: "Ask HN: How did you find your first B2B customers?", score: 84 },
    { k: "threads" as const, where: "Threads · 1d", title: "My posts get views and nobody signs up", score: 72 },
    { k: "facebook" as const, where: "SaaS Founders group · 1d", title: "Anyone found leads in communities, not ads?", score: 68 },
  ];
  return (
    <div data-intro="1" className="lv-hero-frame" aria-hidden="true">
      <div className="lv-app">
        <div className="lv-app-bar">
          <span className="lv-app-dots"><i /><i /><i /></span>
          <span className="lv-app-tab">Sales</span>
          <span className="lv-app-meta">4 people worth a reply this week</span>
        </div>
        <div className="lv-app-body">
          <ul className="lv-app-list">
            {threads.map((t, i) => (
              <li key={t.k} className={i === 0 ? "is-on" : undefined}>
                <SocialTile k={t.k} size={28} radius={4} title={false} />
                <div>
                  <small>{t.where}</small>
                  <b>{t.title}</b>
                </div>
                <span className="lv-mock-score">{t.score}</span>
              </li>
            ))}
          </ul>
          <div className="lv-app-detail">
            <small>r/SaaS · 2 hours ago · 14 comments</small>
            <h3>Built the app. Where are the first 100 users?</h3>
            <blockquote>&ldquo;I built the thing and now I have no idea where the people who need it actually hang out.&rdquo;</blockquote>
            <div className="lv-app-why">
              <span>Score 91</span>
              <span>Pain: no users yet</span>
              <span>Fresh: 2 hours</span>
            </div>
            <div className="lv-app-idea">
              <span className="lv-mock-label">Idea for your reply</span>
              <p>Say where your first users came from and what you would do again. Offer a link to your tool only if they ask.</p>
            </div>
            <div className="lv-mock-actions">
              <span className="is-primary">Open the thread</span>
              <span>Write my reply</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The story I–IV as four numbered frames, in place of the long scroll essay. */
export function StoryFrames({ beats = BEATS }: { beats?: Beat[] }) {
  return (
    <section aria-label="Why it exists" className="lv-panel-section lv-story-section">
      <ol className="lv-container lv-story">
        {beats.map((b) => (
          <li key={b.num} data-rise="1" className="lv-story-frame">
            <span className="lv-story-num">{b.num}</span>
            <h3>{keyed(b.title)}</h3>
            <p>{b.body}</p>
            {b.logos && (
              <ul className="lv-chips" aria-label="Platforms">
                {b.logos.map((k) => <li key={k}><SocialTile k={k} size={26} radius={4} /></li>)}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

const PAIN_ICONS = [LUCIDE.clock, LUCIDE.eye, LUCIDE.code, LUCIDE.trash];

/** The pains as posts the reader could have written this week. */
export function PainCards() {
  return (
    <>
      <ul className="lv-pain-cards">
        {PAINS.map((p, i) => (
          <li key={p} data-rise="1">
            <div className="lv-pain-head">
              <span className="lv-pain-avatar">You</span>
              <small>this week</small>
              <LineIcon d={PAIN_ICONS[i]!} size={18} width={1.8} color="currentColor" />
            </div>
            <p>{p}</p>
          </li>
        ))}
      </ul>
      <p data-rise="1" className="lv-fit-line"><b>Built for</b> {FIT.good}</p>
      <p data-rise="1" className="lv-fit-line is-poor"><b>Probably a poor fit if</b> {FIT.poor}</p>
    </>
  );
}

const PROMISE_ICONS = [LUCIDE.pen, LUCIDE.ban, LUCIDE.shield, LUCIDE.eye];

/** What the product never does, in one dark frame. */
export function PromiseFrame() {
  return (
    <ul className="lv-promise-frame">
      {PROMISES.map((p, i) => (
        <li key={p} data-rise="1">
          <span className="lv-promise-icon"><LineIcon d={PROMISE_ICONS[i]!} size={20} width={1.8} color="currentColor" /></span>
          <p>{p}</p>
        </li>
      ))}
    </ul>
  );
}
