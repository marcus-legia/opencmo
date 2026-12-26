import { priceText, type WorkPrice } from "@/lib/billing/credits";

import { PLAN_LINES } from "./data";

/** The three prices a visitor asks about first; Billing in the app has the whole list. */
const SHOWN = ["email_agent_day", "post_draft", "account_day"];

/** Credits, not plans (owner, 2026-12-23): what it takes to start, and what that pays for. Every number is the database's. */
export function PricingSection({ from, prices }: { from: number; prices: WorkPrice[] }) {
  const lines = SHOWN.flatMap((kind) => prices.find((p) => p.kind === kind) ?? []);
  return (
    <section id="pricing" aria-labelledby="pricing-title">
      <div className="ln-wrap">
        <div className="ln-head"><h2 id="pricing-title">Just ${from} to start. No subscription.</h2></div>
        <div className="ln-offer ln-panel">
          <div>
            <p className="ln-price"><b>${from}</b> gets you started</p>
            <p>Add credits when you need them. 1 credit is $1, and credits don&rsquo;t expire.</p>
            <a className="ln-btn ln-brand" href="#early-access">Get early access</a>
            <p className="ln-fine">You pay once we&rsquo;ve set you up, not when you ask. Unused credits are refunded within 7 days.</p>
          </div>
          <div>
            <ul className="ln-incl">{PLAN_LINES.map((line) => <li key={line}>{line}</li>)}</ul>
            {lines.length ? (
              <dl className="ln-rates" aria-label="Prices in credits">
                {lines.map((p) => <div key={p.kind}><dt>{p.label}</dt><dd>{priceText(p.price)}</dd></div>)}
              </dl>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
