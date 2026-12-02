import type { ReactNode } from "react";

import { STEPS } from "./data";
import { SocialTile } from "./Glyphs";
import type { SocialKey } from "./icons";

/**
 * "How it works" as bento frames (owner, 2026-12-01: "keep the old style, frames like Postiz"): each step is a coloured
 * frame with its label, title and text, and a piece of the product drawn in HTML that bleeds off the frame's edge. The
 * pieces are drawn, not screenshots, so they stay true to what the product does today, follow the theme and stay sharp.
 * Every name and number in them is an example.
 */

type Tone = "brand" | "char" | "paper" | "blue";

function Frame({ step, tone, wide, children }: { step: number; tone: Tone; wide?: boolean; children: ReactNode }) {
  const s = STEPS[step]!;
  return (
    <li data-rise="1" className={`lv-frame is-${tone}${wide ? " is-wide" : ""}`}>
      <div className="lv-frame-text">
        <span className="lv-frame-chip">{String(step + 1).padStart(2, "0")} · {s.title}</span>
        <h3>{FRAME_TITLES[step]}</h3>
        <p>{s.body}</p>
      </div>
      <div className="lv-frame-art" aria-hidden="true">{children}</div>
    </li>
  );
}

/** The frame headlines: each step's job in a few words. The step's own text sits under it. */
const FRAME_TITLES = [
  "People describing the problem you solve",
  "A score, with the quote that earned it",
  "The best way in: a reply, a DM or their email",
  "Who answered, and who went quiet",
  "A week of posts, approved once",
];

/** Hacker News leads and Reddit comes last: the product reads four sources and the page is not about Reddit. */
const THREADS: { k: SocialKey; where: string; title: string; score: number }[] = [
  { k: "ycombinator", where: "Hacker News · 2h", title: "Ask HN: How did you find your first B2B customers?", score: 91 },
  { k: "threads", where: "Threads · 5h", title: "My posts get views and nobody signs up", score: 84 },
  { k: "facebook", where: "SaaS Founders group · 1d", title: "Anyone found leads in communities, not ads?", score: 72 },
  { k: "reddit", where: "r/SaaS · 1d", title: "Built the app. Where are the first 100 users?", score: 68 },
];

function FindArt() {
  return (
    <div className="lv-mock lv-mock-find">
      <div className="lv-mock-bar">
        <span>This week</span>
        <span>4 sources</span>
      </div>
      <ul>
        {THREADS.map((t) => (
          <li key={t.k}>
            <SocialTile k={t.k} size={30} radius={4} title={false} />
            <div>
              <small>{t.where}</small>
              <b>{t.title}</b>
            </div>
            <span className="lv-mock-score">{t.score}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ScoreArt() {
  return (
    <div className="lv-mock lv-mock-score-card">
      <div className="lv-mock-big">
        <b>91</b>
        <span>/ 100</span>
      </div>
      <blockquote>&ldquo;I have no idea where the people who need it actually hang out.&rdquo;</blockquote>
      <dl>
        {[["Pain", 92], ["Fit", 88], ["Fresh", 95]].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd><i style={{ width: `${v}%` }} /></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ReachArt() {
  return (
    <div className="lv-mock lv-mock-reach">
      <span className="lv-mock-label">Idea for your reply</span>
      <p>Answer the question first. Say where your first users came from and what you would try again, and mention your tool only if they ask.</p>
      <span className="lv-mock-warn">Email found on their site</span>
      <div className="lv-mock-actions">
        <span>DM draft</span>
        <span>Email draft</span>
      </div>
    </div>
  );
}

function FollowArt() {
  const rows = [
    { who: "maria_builds", state: "Answered back", tone: "is-good" },
    { who: "kpatel", state: "Signed up", tone: "is-blue" },
    { who: "jt_ships", state: "Quiet 4 days · follow-up drafted", tone: "is-wait" },
  ];
  return (
    <div className="lv-mock lv-mock-follow">
      {rows.map((r) => (
        <div key={r.who}>
          <span className="lv-mock-avatar">{r.who[0]!.toUpperCase()}</span>
          <b>{r.who}</b>
          <span className={`lv-mock-state ${r.tone}`}>{r.state}</span>
        </div>
      ))}
    </div>
  );
}

function PostArt() {
  const posts: { k: SocialKey; text: string }[] = [
    { k: "x", text: "We asked 40 founders where their first users came from." },
    { k: "linkedin", text: "Three questions founders asked this week, and what worked." },
    { k: "threads", text: "What founders tried when their posts got views and no signups." },
  ];
  return (
    <div className="lv-mock lv-mock-post">
      {posts.map((p) => (
        <div key={p.k}>
          <SocialTile k={p.k} size={24} radius={4} title={false} />
          <p>{p.text}</p>
        </div>
      ))}
      <span className="lv-mock-approve">Approve week</span>
    </div>
  );
}

export function BentoSteps() {
  return (
    <ol className="lv-bento">
      <Frame step={0} tone="brand" wide><FindArt /></Frame>
      <Frame step={1} tone="char"><ScoreArt /></Frame>
      <Frame step={2} tone="paper"><ReachArt /></Frame>
      <Frame step={3} tone="paper"><FollowArt /></Frame>
      <Frame step={4} tone="blue"><PostArt /></Frame>
    </ol>
  );
}
