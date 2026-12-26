"use client";

import { useRef, useState } from "react";

import type { WorkPrice } from "@/lib/billing/credits";
import { type DailyMost, dollars, estimateMonth } from "@/lib/billing/estimate";

import { answers, EXAMPLE, type Month, usd, WINS } from "./money-example";
import { type Step, usePilot } from "./Pilot";
import { Slide } from "./Slide";
import { useCount } from "./useCount";

const ALL: readonly string[] = WINS.map((w) => w.id);
const TOUR: Step[] = WINS.map((w): Step => ({ on: `[data-win="${w.id}"]`, rest: 650 }));

/** Five clients marked Won one by one, then the visitor's own numbers on the sliders. The wins never pass the answers. */
export function MoneyDemo({ prices, most, perDay }: { prices: WorkPrice[]; most: DailyMost; perDay: number }) {
  const [won, setWon] = useState(ALL);
  /** Null while the panel shows the example. */
  const [own, setOwn] = useState<Month | null>(null);
  const now = own ?? EXAMPLE;
  const answered = answers(now.emails);
  const clients = Math.min(now.clients, answered);
  const total = own ? clients * own.worth : WINS.reduce((sum, w) => sum + (won.includes(w.id) ? w.worth : 0), 0);
  const month = estimateMonth({ emails: now.emails, posts: 0, networks: [] }, prices, most, perDay);
  const money = useCount(total);
  const cost = useCount(month ? dollars(month.total) : 0);

  const root = useRef<HTMLDivElement>(null);
  const pilot = usePilot(root, TOUR, () => { setOwn(null); setWon([]); });
  if (!month) return null;
  const change = (part: Partial<Month>) => setOwn({ ...now, clients, ...part });

  return (
    <div className="ln-money ln-panel" ref={root}>
      {pilot.cursor}
      <div className="ln-wins">
        <div className="ln-calc-top"><h3>They said yes</h3>{pilot.control}</div>
        <ul>
          {WINS.map((w) => {
            const on = won.includes(w.id);
            return (
              <li key={w.id}>
                <b>{w.who}</b><span>{w.what}</span>
                <button type="button" className="ln-btn" data-win={w.id} aria-pressed={on} aria-label={`Won: ${w.who}, ${usd(w.worth)}`} onClick={() => { setOwn(null); setWon((ids) => (on ? ids.filter((id) => id !== w.id) : [...ids, w.id])); }}>{on ? usd(w.worth) : "Won"}</button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="ln-earned">
        <p className="ln-eg">{own ? "Your numbers" : "Example"}</p>
        <p>Clients won</p>
        <p className="ln-total" aria-hidden="true">{usd(money)}</p>
        <p>Emails and Gmail</p>
        <p className="ln-spent" aria-hidden="true">${cost}</p>
        <p className="ln-sr" role={pilot.running ? undefined : "status"}>{`${usd(total)} won, $${dollars(month.total)} for the emails`}</p>
      </div>
      <div className="ln-own">
        <h3>Now with your numbers</h3>
        <Slide name="money-emails" label="Emails a month" value={now.emails} min={200} max={3000} step={100} set={(emails) => change({ emails })} />
        <Slide name="money-clients" label={`Clients won, of ${answered} answers`} value={clients} max={answered} step={1} set={(n) => change({ clients: n })} />
        <Slide name="money-worth" label="What one client is worth" value={now.worth} min={500} max={25000} step={500} set={(worth) => change({ worth })} show={usd} />
      </div>
    </div>
  );
}
