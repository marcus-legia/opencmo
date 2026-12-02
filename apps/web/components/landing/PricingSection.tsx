"use client";

import { useState } from "react";

import { billedLine, BRAND, dollars, INCLUDED, saveDollars, termName, USUAL_WAY, type Prices } from "./data";
import { LineIcon, LogoMark } from "./Glyphs";

/**
 * One price, the prepaid plan (3 months) by default. The usual way (time and tools, estimates footnoted below) sits next to the
 * offer. Deliberately NOT animated: this part has to read at a glance. On phones the offer comes first.
 *
 * Month to month is the quiet option (owner, 2026-12-02): the prepaid plan is the offer, so its pill is the loud one
 * and the line under the price is the app's own paywall line (`components/billing/OfferCard.tsx`). What the card is
 * actually charged still has to be stated, so `billedLine` moves into the fine print next to the form.
 */
export function PricingSection({ prices, action }: { prices: Prices; action: string }) {
  const [annual, setAnnual] = useState(true);
  const price = annual ? prices.annual : prices.monthly;
  const save = `$${dollars(saveDollars(prices.term, prices.monthly, prices.annualBilled))}`;
  const billed = billedLine(prices.term, prices.annualBilled);

  return (
    <section id="pricing" aria-labelledby="pricing-title" className="lv-panel-section is-pricing">
      <div className="lv-container lv-stack-40">
        <div className="lv-pricing-head">
          <div className="lv-stack-16">
            <p className="lv-eyebrow">Pricing</p>
            <h2 id="pricing-title" className="lv-h2 is-lg">One plan. <span className="lv-accent">The whole thing.</span></h2>
            <p className="lv-lede is-wide">Social listening, the email finder and outreach, the weekly posts and the credits for the AI work, for one price.</p>
          </div>
          <div role="radiogroup" aria-label="Billing" className="lv-segment is-billing">
            <button type="button" role="radio" aria-checked={!annual} className={annual ? "" : "is-on"} onClick={() => setAnnual(false)}>Monthly</button>
            <button type="button" role="radio" aria-checked={annual} className={`is-annual ${annual ? "is-on" : ""}`} onClick={() => setAnnual(true)}>
              {termName(prices.term)}<span className="lv-save">Save {save}</span>
            </button>
          </div>
        </div>

        <div className="lv-pricing-grid">
          <article aria-label="The usual way" className="lv-usual">
            <div className="lv-usual-head"><h3>What you&apos;re juggling today</h3></div>
            <ul>
              {USUAL_WAY.map((r) => (
                <li key={r.who}><b>{r.who}</b><span className="is-text">{r.cost}</span></li>
              ))}
            </ul>
          </article>

          <article aria-label={BRAND} className="lv-offer">
            <div className="lv-offer-head">
              <h3><LogoMark size={24} />{BRAND}</h3>
            </div>
            <div className="lv-offer-price">
              <p>
                {annual && <s>${dollars(prices.monthly)}</s>}
                <strong>${dollars(price)}</strong>
                <span>/ month</span>
              </p>
              {annual && prices.term === "quarter" ? (
                <span className="is-key">Customers come in the 3rd month, NOT the first.</span>
              ) : annual ? (
                <span>{billed}</span>
              ) : (
                <span>{`Billed monthly · ${termName(prices.term).toLowerCase()} saves ${save}`}</span>
              )}
            </div>
            <ul className="lv-included">
              {INCLUDED.map((f) => (
                <li key={f.title}>
                  <span className="lv-included-icon"><LineIcon d={f.icon} size={15} width={2} /></span>
                  <span><b>{f.title}</b><small>{f.body}</small></span>
                </li>
              ))}
            </ul>
            <div className="lv-offer-zone">
              <span>Hand the boring half to {BRAND}</span>
              <form action={action} className="lv-pill-form is-dark">
                <label htmlFor="price-site" className="sr-only">Your website</label>
                <input id="price-site" name="site" type="text" inputMode="url" autoComplete="url" required placeholder="yourcompany.com" />
                <button type="submit" className="lv-btn-terra">Start with your website</button>
              </form>
              <small>
                {annual ? `${billed}. ` : `Billed $${dollars(prices.monthly)} a month. `}
                3-day free trial: you add a card, pay $0 today, and are charged when the 3 days end unless you cancel
                first. Cancel anytime. Not for you? Full refund within 7 days of your first payment.
              </small>
            </div>
          </article>
        </div>
        <p className="lv-fineprint">The figures on the left are typical 2026 time and tool costs for one founder doing this by hand. They are estimates, not quotes.</p>
      </div>
    </section>
  );
}
