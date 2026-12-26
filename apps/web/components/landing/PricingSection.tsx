import { agentDayLabel, priceText, type WorkPrice } from "@/lib/billing/credits";
import { TEXT_MAX } from "@/lib/cmo/posting-plan";
import { DEFAULT_SETTINGS } from "@/lib/outreach/view";

import { PLAN_LINES } from "./data";
import { SOCIAL } from "./icons";
import { PriceCalculator } from "./PriceCalculator";

/** The prices a visitor asks about first; Billing in the app has the whole list. */
const SHOWN = ["email_agent_day", "post_draft", "account_day", "mailbox_day"];

/** The four paths the calculator draws, so the page does not send it every logo. */
const LOGOS = { x: SOCIAL.x.d, threads: SOCIAL.threads.d, linkedin: SOCIAL.linkedin.d, facebook: SOCIAL.facebook.d };

/**
 * Credits, not plans (owner, 2026-12-23): what it takes to start, then what a month of real work comes to. Every number
 * is the database's. Prices are never shown for one business or one email: Creem does not allow selling lists of people.
 */
export function PricingSection({ from, prices }: { from: number; prices: WorkPrice[] }) {
  const lines = SHOWN.flatMap((kind) => prices.find((p) => p.kind === kind) ?? [])
    .map((p) => (p.kind === "email_agent_day" ? { ...p, label: agentDayLabel(DEFAULT_SETTINGS.perDay) } : p));
  const link = prices.find((p) => p.kind === "x_link");
  return (
    <section id="pricing" aria-labelledby="pricing-title">
      <div className="ln-wrap">
        <div className="ln-head">
          <h2 id="pricing-title">Just <span className="ln-key">${from} to start</span>. No subscription.</h2>
          <p className="ln-lede">Pay for the cold emails and posts you use. 1 credit is $1, you add them when you need them, and they don&rsquo;t expire.</p>
        </div>
        <PriceCalculator prices={prices} most={TEXT_MAX} perDay={DEFAULT_SETTINGS.perDay} logos={LOGOS} />
        <p className="ln-fine ln-under">
          An estimate for 30 days at today&rsquo;s prices. Each business gets a first email and two follow-ups, and the number of emails includes them. X and Threads share a post; LinkedIn and Facebook get their own.
          {link ? ` An X post with a link in it uses ${priceText(link.price)} more.` : ""}
        </p>
        <div className="ln-terms">
          <ul className="ln-incl">{PLAN_LINES.map((line) => <li key={line}>{line}</li>)}</ul>
          <div>
            {lines.length ? (
              <dl className="ln-rates" aria-label="Prices in credits">
                {lines.map((p) => <div key={p.kind}><dt>{p.label}{p.unit === "day" && !p.label.endsWith("day") ? ", a day" : ""}</dt><dd>{priceText(p.price)}</dd></div>)}
              </dl>
            ) : null}
            <p className="ln-fine">You pay once we&rsquo;ve set you up, not when you ask. Unused credits are refunded within 7 days.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
