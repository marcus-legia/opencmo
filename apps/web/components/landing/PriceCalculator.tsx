"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";

import type { WorkPrice } from "@/lib/billing/credits";
import { type DailyMost, dollars, estimateMonth, mostPosts, type Network, NETWORKS } from "@/lib/billing/estimate";

import { gsap, prefersReducedMotion } from "./motion";
import { type Step, usePilot } from "./Pilot";

const NAMES: Record<Network, string> = { x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook" };
const EMAILS = 1000;
/** A post a day on each of the four networks. */
const POSTS = 120;
const STEP = 10;

/** Counts to `value`, or jumps there without motion. */
function useCount(value: number): number {
  const [shown, setShown] = useState(value);
  const at = useRef({ n: value });
  useEffect(() => {
    if (prefersReducedMotion()) {
      at.current.n = value;
      setShown(value);
      return;
    }
    const tween = gsap.to(at.current, { n: value, duration: 0.45, ease: "power2.out", onUpdate: () => setShown(Math.round(at.current.n)) });
    return () => { tween.kill(); };
  }, [value]);
  return shown;
}

/**
 * How much a month of work comes to. It opens on the example with the smallest total, then the cursor adds posts to it.
 * Every number comes from the price list the page was given.
 */
export function PriceCalculator({ prices, most, perDay, logos }: { prices: WorkPrice[]; most: DailyMost; perDay: number; logos: Record<Network, string> }) {
  const [emails, setEmails] = useState(EMAILS);
  const [wanted, setPosts] = useState(0);
  const [networks, setNetworks] = useState<Network[]>([]);
  const limit = mostPosts(networks, most);
  const posts = Math.min(wanted, limit);
  const month = estimateMonth({ emails, posts, networks }, prices, most, perDay);
  const total = useCount(month ? dollars(month.total) : 0);

  const root = useRef<HTMLDivElement>(null);
  const round = (value: number) => Math.round(value / STEP) * STEP;
  const tour: Step[] = [
    { on: "[data-emails]", drag: { to: EMAILS, set: (v) => setEmails(round(v)) }, rest: 1600 },
    ...NETWORKS.map((n): Step => ({ on: `[data-network="${n}"]`, rest: 250 })),
    { on: "[data-posts]", drag: { to: POSTS, set: (v) => setPosts(round(v)) }, rest: 1200 },
  ];
  const pilot = usePilot(root, tour, () => { setEmails(100); setPosts(0); setNetworks([]); });
  if (!month) return null;

  const pick = (e: number, p: number) => { setEmails(e); setPosts(p); setNetworks(p ? [...NETWORKS] : []); };
  const examples = [
    { label: `${EMAILS.toLocaleString("en-US")} emails`, emails: EMAILS, posts: 0 },
    { label: `${POSTS} posts, four networks`, emails: 0, posts: POSTS },
    { label: "Both", emails: EMAILS, posts: POSTS },
  ];
  const parts = [
    { key: "emails", label: "Email agent: finding, checking, writing", units: month.emails },
    { key: "posts", label: "Post agents: planning, writing", units: month.posts },
    { key: "accounts", label: "Connected Gmail and social accounts", units: month.accounts },
  ];
  const toggle = (n: Network) => setNetworks((on) => {
    const next = on.includes(n) ? on.filter((x) => x !== n) : NETWORKS.filter((x) => x === n || on.includes(x));
    // The first network brings a post a day, so choosing one always shows what it adds.
    if (on.length === 0 && wanted === 0 && !pilot.running) setPosts(30);
    return next;
  });

  return (
    <div className="ln-calc ln-panel" ref={root}>
      {pilot.cursor}
      <div className="ln-calc-work">
        <div className="ln-calc-top"><h3>What would your month cost?</h3>{pilot.control}</div>
        <label className="ln-slide">
          <span>Emails you send a month <b>{emails.toLocaleString("en-US")}</b></span>
          <input type="range" className="ln-range" data-emails="" min={0} max={EMAILS * 2} step={STEP} value={emails} style={{ "--at": `${(emails / (EMAILS * 2)) * 100}%` } as CSSProperties} onChange={(e) => setEmails(Number(e.target.value))} />
        </label>
        <div className="ln-nets" role="group" aria-label="Networks you post on">
          {NETWORKS.map((n) => (
            <button key={n} type="button" data-network={n} aria-pressed={networks.includes(n)} onClick={() => toggle(n)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={logos[n]} /></svg>{NAMES[n]}</button>
          ))}
        </div>
        <label className="ln-slide">
          <span>Posts you publish a month <b>{posts}</b></span>
          <input type="range" className="ln-range" data-posts="" min={0} max={limit || POSTS} step={STEP} value={posts} disabled={!limit} style={{ "--at": `${(posts / (limit || POSTS)) * 100}%` } as CSSProperties} onChange={(e) => setPosts(Number(e.target.value))} />
        </label>
        <div className="ln-examples" role="group" aria-label="Examples">
          {examples.map((x) => (
            <button key={x.label} type="button" onClick={() => pick(x.emails, x.posts)}>
              {x.label}<b>${dollars(estimateMonth({ emails: x.emails, posts: x.posts, networks: NETWORKS }, prices, most, perDay)!.total)}</b>
            </button>
          ))}
        </div>
      </div>
      <div className="ln-calc-sum">
        <div className="ln-calc-total">
          <p>About</p>
          <p className="ln-total" aria-hidden="true">${total}</p>
          <p className="ln-sr" role={pilot.running ? undefined : "status"}>{`About $${dollars(month.total)} for the month`}</p>
          <p>for the month, rounded up</p>
        </div>
        <div className="ln-calc-parts">
          <div className="ln-split" aria-hidden="true">{parts.map((p) => <i key={p.key} data-part={p.key} style={{ flexGrow: p.units }} />)}</div>
          <ul>{parts.map((p) => <li key={p.key} data-part={p.key}><span>{p.label}</span><b>${(p.units / 1000).toFixed(2)}</b></li>)}</ul>
          <a className="ln-btn ln-brand" href="#early-access">Get early access</a>
        </div>
      </div>
    </div>
  );
}
