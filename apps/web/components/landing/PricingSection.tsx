"use client";

import { useState } from "react";

import { billedLine, dollars, PLAN_LINES, saveDollars, termName, type Prices } from "./data";

/** One plan, the prepaid term first. What the card is charged is always stated under the price. */
export function PricingSection({ prices, action }: { prices: Prices; action: string }) {
  const [prepaid, setPrepaid] = useState(true);
  const save = saveDollars(prices.term, prices.monthly, prices.annualBilled);

  return (
    <section id="pricing" aria-labelledby="pricing-title">
      <div className="ln-wrap">
        <div className="ln-head"><h2 id="pricing-title">One plan, all six agents</h2></div>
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
            <a className="ln-btn ln-brand" href={action}>Start free trial</a>
            <p className="ln-fine">Add a card, pay $0 today. Cancel within 3 days and pay nothing.</p>
          </div>
          <div>
            <ul className="ln-incl">{PLAN_LINES.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        </div>
      </div>
    </section>
  );
}
