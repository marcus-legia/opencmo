"use client";

import { type ReactNode, useState } from "react";

import { BillingButton } from "@/components/billing/BillingButton";
import { billedLine, dollars, INCLUDED, savePercent, termName, type PrepaidTerm } from "@/components/landing/data";
import { LineIcon, LogoMark } from "@/components/landing/Glyphs";

export type OfferPlan = { slug: string; price: number; billedPrice: number; interval?: "month" | PrepaidTerm };

/**
 * The plan as the landing page's pricing shows it (owner, 2026-11-23: "the paywall should catch the eye like the
 * landing's pricing"): the brand-orange card, Monthly / 3 months, the big price, what is included and one white button.
 * The prepaid plan opens first, marked as the best offer (owner, 2026-12-01). Used by the plan sheet (a 402), the
 * paywall and Billing for a free account. Prices come from the catalogue rows passed in.
 */
export function OfferCard({
  monthly,
  prepaid: annual,
  site,
  label = "Upgrade now",
  testId,
  top,
  fineprint,
}: {
  monthly?: OfferPlan;
  /** The plan paid for several months at once: 3 months, or a year before 2026-12-01. */
  prepaid?: OfferPlan;
  site?: string;
  label?: string;
  /** Test id for each Monthly / Annual option, from its slug. */
  testId?: (slug: string) => string;
  /** Above the plan name, inside the card: the plan sheet's title and close button. */
  top?: ReactNode;
  /** The line under the button; the paywall states the trial's terms there (owner, 2026-11-30). */
  fineprint?: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const options = [monthly, annual].filter((plan): plan is OfferPlan => Boolean(plan));
  // The prepaid plan first, as on the landing page.
  const chosen = options.find((plan) => plan.slug === picked) ?? annual ?? monthly;
  if (!chosen) return null;
  const isAnnual = chosen === annual;
  const term: PrepaidTerm = annual?.interval === "year" ? "year" : "quarter";
  const save = monthly && annual && monthly.price > 0 ? savePercent({ monthly: monthly.price, annual: annual.price }) : 0;

  return (
    <article className="up-offer" aria-label="Ferreto Pro" data-testid="offer-card">
      {top}
      <div className="up-offer-head">
        <h3>
          <LogoMark size={22} />
          Ferreto <span className="up-offer-pro">Pro</span>
        </h3>
        {options.length > 1 ? (
          <div role="radiogroup" aria-label="Billing" className="up-segment">
            {options.map((plan) => {
              const on = plan.slug === chosen.slug;
              const yearly = plan === annual;
              return (
                <button key={plan.slug} type="button" role="radio" aria-checked={on} className={on ? "is-on" : ""} data-testid={testId?.(plan.slug)} onClick={() => setPicked(plan.slug)}>
                  {yearly ? termName(term) : "Monthly"}
                  {yearly && save > 0 ? <span className="up-save">-{save}%</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <div className="up-offer-price">
        <p>
          {isAnnual && monthly ? <s>${dollars(monthly.price)}</s> : null}
          <strong>${dollars(chosen.price)}</strong>
          <span>/ month</span>
        </p>
        <span>
          {isAnnual ? billedLine(term, chosen.billedPrice) : save > 0 ? `Billed monthly · ${termName(term).toLowerCase()} saves ${save}%` : "Billed monthly"}
        </span>
        {isAnnual && save > 0 ? (
          <span className="up-best" data-testid="offer-best">
            Best offer
          </span>
        ) : null}
      </div>
      <IncludedList />
      <div className="up-cta-zone">
        <BillingButton path="/api/v1/billing/checkout" product={chosen.slug} site={site} label={`${label} →`} className="up-cta" />
        <small>{fineprint ?? "Secure checkout by Creem. Cancel anytime, full refund within 7 days. Nothing is ever posted for you."}</small>
      </div>
    </article>
  );
}

/** What the plan includes, on white icon tiles: the same lines as the landing page's pricing. */
export function IncludedList() {
  return (
    <ul className="up-included">
      {INCLUDED.map((line) => (
        <li key={line.title}>
          <span className="up-included-icon" aria-hidden="true">
            <LineIcon d={line.icon} size={15} width={2} color="currentColor" />
          </span>
          <span>
            <b>{line.title}</b>
            <small>{line.body}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}
