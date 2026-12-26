"use client";

import { useState } from "react";

import { billedLine, dollars, PLAN_LINES, saveDollars, termName, type Prices } from "./data";

/** One plan, the prepaid term first. What the card is charged is always stated under the price. */
export function PricingSection({ prices }: { prices: Prices }) {
  const [prepaid, setPrepaid] = useState(true);
  const save = saveDollars(prices.term, prices.monthly, prices.annualBilled);

  return (
    <section id="pricing" aria-labelledby="pricing-title">
      <div className="ln-wrap">
        <div className="ln-head"><h2 id="pricing-title">One client pays for it</h2></div>
        <div className="ln-offer ln-panel">
          <div>
            <div className="ln-seg" role="radiogroup" aria-label="Billing period">
              <button type="button" role="radio" aria-checked={prepaid} onClick={() => setPrepaid(true)}>{termName(prices.term)}</button>
              <button type="button" role="radio" aria-checked={!prepaid} onClick={() => setPrepaid(false)}>Monthly</button>
            </div>
            <p className="ln-price"><b>${dollars(prepaid ? prices.annual : prices.monthly)}</b> a month</p>
            <p className="ln-fine">
              {prepaid ? <>{billedLine(prices.term, prices.annualBilled)}. {save > 0 && <span className="ln-save">Save ${dollars(save)}.</span>}</> : "Billed monthly."}
            </p>
            <a className="ln-btn ln-brand" href="#early-access">Get early access</a>
            <p className="ln-fine">You pay once we&rsquo;ve set you up, not when you ask. Cancel anytime.</p>
          </div>
          <div>
            <ul className="ln-incl">{PLAN_LINES.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        </div>
      </div>
    </section>
  );
}
