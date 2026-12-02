import type { Beat } from "./data";
import { BEATS, BOSS, FIT, PAINS, POST_CHANNELS, SALES_SOURCES } from "./data";
import { SocialTile } from "./Glyphs";

/**
 * The landing's other sections as frames (owner, 2026-12-01, after Postiz): the product under the hero, the story as
 * four numbered frames, the pains and the promises as bento cards with a piece of the product drawn beside them. The
 * words are the ones in `data.ts`; only the layout lives here. Every name, number and time drawn in a mock is an
 * example of a founder's week, which the page says in so many words under each bento.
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
    <ul className="lv-chips lv-hero-sources" aria-label="Listens on Hacker News, Threads, Facebook groups and Reddit">
      {SALES_SOURCES.map((k) => (
        <li key={k}><SocialTile k={k} size={30} radius={4} /></li>
      ))}
    </ul>
  );
}

/** The week's threads, newest first. Hacker News leads: the page is not built around Reddit (owner, 2026-12-02). */
const THREADS = [
  { k: "ycombinator" as const, where: "Hacker News · 2h", title: "Ask HN: How did you find your first B2B customers?", score: 91 },
  { k: "threads" as const, where: "Threads · 5h", title: "My posts get views and nobody signs up", score: 84 },
  { k: "facebook" as const, where: "SaaS Founders group · 1d", title: "Anyone found leads in communities, not ads?", score: 72 },
  { k: "reddit" as const, where: "r/SaaS · 1d", title: "Built the app. Where are the first 100 users?", score: 68 },
];

/** The product under the hero: a week's people on the left, the one picked on the right with the quote and the way in. */
export function HeroFrame() {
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
            {THREADS.map((t, i) => (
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
            <small>Hacker News · 2 hours ago · 23 comments</small>
            <h3>Ask HN: How did you find your first B2B customers?</h3>
            <blockquote>&ldquo;I built the thing and now I have no idea where the people who need it actually hang out.&rdquo;</blockquote>
            <div className="lv-app-why">
              <span>Score 91</span>
              <span>Pain: no users yet</span>
              <span>Fresh: 2 hours</span>
            </div>
            <div className="lv-app-idea">
              <span className="lv-mock-label">Best way in</span>
              <p>Answer the question first: say where your first users came from and what you would do again. Their
                email is on the site they linked, so an email works too.</p>
            </div>
            <div className="lv-mock-actions">
              <span className="is-primary">Open the thread</span>
              <span>Write my reply</span>
              <span>Email draft</span>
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
          <li key={b.num} className="lv-story-frame">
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

/** Where your buyers are talking: four sources, and a question mark where the score would be. */
function WhereArt() {
  const rows = [
    { k: "ycombinator" as const, where: "Hacker News", line: "Who is asking right now?" },
    { k: "threads" as const, where: "Threads", line: "No idea, you weren't there" },
    { k: "facebook" as const, where: "Facebook groups", line: "Private, 14,000 members" },
    { k: "reddit" as const, where: "Reddit", line: "Six subreddits, one hour a day" },
  ];
  return (
    <div className="lv-mock lv-mock-find">
      <div className="lv-mock-bar">
        <span>Talking about your problem</span>
        <span>This week</span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.k}>
            <SocialTile k={r.k} size={30} radius={4} title={false} />
            <div>
              <small>{r.where}</small>
              <b>{r.line}</b>
            </div>
            <span className="lv-mock-score">?</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A good lead, and no way to email them. */
function NoEmailArt() {
  const rows = [
    { tag: "M", who: "maria_builds", state: "Asked for a tool like yours", tone: "is-good" },
    { tag: "W", who: "mariabuilds.com", state: "No email on the page", tone: "is-wait" },
    { tag: "@", who: "Her email", state: "Still looking, 20 minutes in", tone: "is-wait" },
  ];
  return (
    <div className="lv-mock lv-mock-follow">
      {rows.map((r) => (
        <div key={r.who}>
          <span className="lv-mock-avatar">{r.tag}</span>
          <b>{r.who}</b>
          <span className={`lv-mock-state ${r.tone}`}>{r.state}</span>
        </div>
      ))}
    </div>
  );
}

/** Views, and nothing behind them. */
function NoSignupsArt() {
  const rows: [string, number, string][] = [
    ["Posts", 30, "12"],
    ["Views", 86, "1,240"],
    ["Replies", 8, "3"],
    ["Signups", 0, "0"],
  ];
  return (
    <div className="lv-mock lv-mock-score-card">
      <div className="lv-mock-big">
        <b>0</b>
        <span>signups</span>
      </div>
      <dl>
        {rows.map(([label, width, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><i style={{ width: `${width}%` }} /></dd>
            <span>{value}</span>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The week, split between the chores and the product. 20 hours of chores is the 4 hours a day `BOSS` names. */
function HoursArt() {
  return (
    <div className="lv-mock lv-mock-hours">
      <div className="lv-mock-bar">
        <span>Your week</span>
        <span>30 hours</span>
      </div>
      <div className="lv-hours-bar">
        <i className="is-grind" style={{ width: "67%" }} />
        <i className="is-ship" style={{ width: "33%" }} />
      </div>
      <div className="lv-hours-key">
        <span><b />Scrolling, writing, chasing — 20 hours, 4 a day</span>
        <span><b />The product you meant to build — 10 hours</span>
      </div>
    </div>
  );
}

const PAIN_CHIPS = ["This week · where?", "This week · a good lead", "This week · posts", "This week · hours"];
const PAIN_ARTS = [WhereArt, NoEmailArt, NoSignupsArt, HoursArt];
/** One blue card per bento, as in "How it works": the hours, because the next section answers them. */
const PAIN_TONES = ["is-paper", "is-paper", "is-paper", "is-blue"];

/** "Let me guesssss": each pain as a bento card with the week that caused it drawn beside it. */
export function PainBento() {
  return (
    <>
      <ol className="lv-bento lv-pain-bento">
        {PAINS.map((p, i) => {
          const Art = PAIN_ARTS[i]!;
          return (
            <li key={p} className={`lv-frame ${PAIN_TONES[i]}`}>
              <div className="lv-frame-text">
                <span className="lv-frame-chip">{PAIN_CHIPS[i]}</span>
                <h3>{p}</h3>
              </div>
              <div className="lv-frame-art" aria-hidden="true"><Art /></div>
            </li>
          );
        })}
      </ol>
      <div className="lv-stack-18">
        <p className="lv-fit-line"><b>Built for</b> {FIT.good}</p>
        <p className="lv-fit-line is-poor"><b>Probably a poor fit if</b> {FIT.poor}</p>
      </div>
    </>
  );
}

/** The four hours Ferreto works through while you sleep, against the twenty minutes left for you. */
function HandoffArt() {
  const rows = [
    { tag: "1", job: "Reading and filtering threads", time: "2 h 10 m" },
    { tag: "2", job: "Scoring and drafting replies", time: "1 h 20 m" },
    { tag: "3", job: "Planning the week of posts", time: "30 m" },
  ];
  return (
    <div className="lv-mock lv-mock-follow">
      <div className="lv-mock-bar">
        <span>Done for you, overnight</span>
        <span>4 h 00 m</span>
      </div>
      {rows.map((r) => (
        <div key={r.tag}>
          <span className="lv-mock-avatar">{r.tag}</span>
          <b>{r.job}</b>
          <span className="lv-mock-state is-good">{r.time}</span>
        </div>
      ))}
      <div className="is-mine">
        <span className="lv-mock-avatar">You</span>
        <b>Pick, edit, send</b>
        <span className="lv-mock-state is-blue">20 m</span>
      </div>
    </div>
  );
}

/** The queue: everything waits for a yes. */
function ApproveArt() {
  return (
    <div className="lv-mock lv-mock-post">
      <div>
        <SocialTile k={SALES_SOURCES[0]!} size={24} radius={4} title={false} />
        <p>Reply to Ask HN, ready to send from your account</p>
      </div>
      <div>
        <SocialTile k={POST_CHANNELS[0]!} size={24} radius={4} title={false} />
        <p>Tuesday post, written from your week</p>
      </div>
      <div className="lv-mock-actions">
        <span className="is-primary">Approve</span>
        <span>Edit</span>
        <span>Skip</span>
      </div>
    </div>
  );
}

/** The week's pipeline, with what is waiting on the founder marked. */
function PipelineArt() {
  const tiles: { n: string; label: string; wait?: boolean }[] = [
    { n: "41", label: "Found" },
    { n: "12", label: "You replied" },
    { n: "9", label: "Answered back" },
    { n: "3", label: "Signed up" },
    { n: "4", label: "Waiting on you", wait: true },
  ];
  return (
    <div className="lv-mock">
      <div className="lv-mock-bar">
        <span>This week</span>
        <span>Your pipeline</span>
      </div>
      <div className="lv-pipe">
        {tiles.map((t) => (
          <span key={t.label} className={t.wait ? "is-wait" : undefined}>
            <b>{t.n}</b>
            <small>{t.label}</small>
          </span>
        ))}
      </div>
    </div>
  );
}

const BOSS_ARTS = [HandoffArt, ApproveArt, PipelineArt];
/** The hours card leads, wide and dark; the queue sits beside it; the pipeline runs blue under both. */
const BOSS_SHAPE = ["is-char is-wide", "is-paper", "is-blue is-full"];

/** "You're the boss": what the founder gets back, as bento cards. */
export function BossBento() {
  return (
    <ol className="lv-bento lv-boss-bento">
      {BOSS.map((card, i) => {
        const Art = BOSS_ARTS[i]!;
        return (
          <li key={card.chip} className={`lv-frame ${BOSS_SHAPE[i]}`}>
            <div className="lv-frame-text">
              <span className="lv-frame-chip">{card.chip}</span>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
            </div>
            <div className="lv-frame-art" aria-hidden="true"><Art /></div>
          </li>
        );
      })}
    </ol>
  );
}
