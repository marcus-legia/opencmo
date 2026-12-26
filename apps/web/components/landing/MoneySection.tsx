import type { WorkPrice } from "@/lib/billing/credits";
import { dollars, estimateMonth } from "@/lib/billing/estimate";
import { TEXT_MAX } from "@/lib/cmo/posting-plan";
import { DEFAULT_SETTINGS } from "@/lib/outreach/view";

import { EXAMPLE, SOLD, usd } from "./money-example";
import { MoneyDemo } from "./MoneyDemo";

/** Hunter, 31 million emails sent in 2025: sales sequences get an answer from 3% of the people written to. Read 2026-12-26. */
const STUDY = "https://hunter.io/the-state-of-cold-email";

/**
 * What won clients bring in beside what the emails cost (owner, 2026-12-26). Ferreto has no customers' results to show
 * yet, so the headline itself says "say you win", and the page says "example" above it, beside the number and under the
 * panel. The cost is worked out
 * from the price list; without one there is no section.
 */
export function MoneySection({ prices }: { prices: WorkPrice[] }) {
  const month = estimateMonth({ emails: EXAMPLE.emails, posts: 0, networks: [] }, prices, TEXT_MAX, DEFAULT_SETTINGS.perDay);
  if (!month) return null;
  return (
    <section id="worth" aria-labelledby="worth-title"><div className="ln-wrap">
      <div className="ln-head">
        <p className="ln-eg">An example month</p>
        <h2 id="worth-title">Say you win five clients worth <span className="ln-key">{usd(SOLD)}</span>. The cold emails cost ${dollars(month.total)}.</h2>
        <p className="ln-lede">When a business says yes, press Won and type what the work is worth. The app keeps the total next to what the Email agent used, so you always know if it pays.</p>
      </div>
      <MoneyDemo prices={prices} most={TEXT_MAX} perDay={DEFAULT_SETTINGS.perDay} />
      <p className="ln-fine ln-under">
        A made-up example, not a customer&rsquo;s result or a promise. You may win fewer clients, or none. The number of answers uses the 3% average for sales emails in <a href={STUDY} rel="noreferrer" target="_blank">Hunter&rsquo;s study of 31 million emails</a>. The cost is for 30 days at today&rsquo;s prices, with your Gmail connected.
      </p>
    </div></section>
  );
}
