import { BillingButton } from "@/components/billing/BillingButton";
import { OfferCard, type OfferPlan } from "@/components/billing/OfferCard";
import { SwitchAnnual } from "@/components/billing/SwitchAnnual";
import { LocalTime } from "@/components/LocalTime";
import { PageHeader } from "@/components/today/PageHeader";
import { SettingsFrame } from "@/components/today/SettingsFrame";
import type { SellablePlan } from "@/lib/billing-catalog";
import { billedLine, dollars, USUAL_WAY } from "@/components/landing/data";
import type { PlanUsage } from "@/lib/billing/usage";
import { SUPPORT_EMAIL } from "@/lib/site";
import type { LedgerEntry } from "@/lib/types";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, chipDot, meter, surface, surfaceHead } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

type Pack = { slug: string; credits: number; price_cents: number };

/**
 * The payment rows in plain words. The page passes only the rows Creem's webhook wrote; their `reason` strings are set in
 * SQL (`process_creem_event`, `grant_annual_credits`). Credit counts stay hidden, as everywhere under the fair-use bar.
 */
const PAYMENT_LABEL: Record<string, string> = {
  "Plan payment": "Plan payment",
  "Annual plan monthly credits": "This month's allowance from your annual plan",
  "3-month plan monthly credits": "This month's allowance from your 3-month plan",
  "Credit pack purchase": "Extra pack for this month",
  Refund: "Refund",
  "Payment dispute": "Payment disputed",
  "Trial credits": "Free trial started",
  "Trial ended": "Free trial ended",
};

/** "18 Dec": the reset date the way the pause message says it. */
function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * Billing (Settings.dc.html › Billing). Prices only from the catalogue rows (no row, no number), packs only for paid
 * plans, checkout and the portal through Creem. A paid plan shows one fair-use bar (wave 2) instead of a balance: what the
 * founder reads is how much of this month is used and when it resets, not credits per click.
 */
export function BillingV2({
  planId,
  paid,
  plans,
  packs,
  ledger,
  usage,
  hasPortal,
  justPaid,
  start,
  site,
  trialEndsAt = null,
}: {
  planId: string;
  paid: boolean;
  plans: SellablePlan[];
  packs: Pack[];
  planCredit: SellablePlan | undefined;
  ledger: LedgerEntry[];
  usage: PlanUsage;
  hasPortal: boolean;
  justPaid: boolean;
  start: boolean;
  site?: string;
  /** When the 3-day trial turns into the first payment (`my_trial_end`); null when not trialing. */
  trialEndsAt?: string | null;
}) {
  const current = plans.find((plan) => plan.id === planId);
  // The prepaid plan on sale: 3 months from 2026-12-01, a year before.
  const prepaid = plans.find((plan) => plan.interval !== "month" && plan.id !== "free" && plan.slug);
  // Only a paid monthly founder, and only while the prepaid row is on sale (A7).
  const switchTo = paid && usage.interval === "month" ? prepaid : undefined;
  const shown = plans.filter((plan) => plan.id === "free" || plan.slug || plan.id === planId);
  const toOffer = (plan: SellablePlan | undefined): OfferPlan | undefined =>
    plan?.slug ? { slug: plan.slug, price: plan.price, billedPrice: plan.billedPrice, interval: plan.interval } : undefined;
  const monthlyOffer = toOffer(plans.find((plan) => plan.interval === "month" && plan.id !== "free" && plan.slug));
  const prepaidOffer = toOffer(prepaid);
  // A free account sees the offer as the landing page shows it (owner, 2026-11-23) instead of the grid of plan boxes.
  const showOffer = !paid && Boolean(monthlyOffer || prepaidOffer);
  // Every paid plan is Pro; the catalogue rows are named by how they bill ("Monthly", "3 months").
  const planName = "Pro";
  // How the founder's own subscription bills: a founder still on the year keeps it after it stopped being sold, and
  // the `creator` row on sale is then the 3 months, so the subscription's interval decides, not the row.
  const ownInterval = usage.interval ?? current?.interval;
  const billing = ownInterval === "year" ? "billed yearly" : ownInterval === "quarter" ? "billed every 3 months" : "billed monthly";
  return (
    <SettingsFrame current="billing">
      <div data-testid="v2-billing" className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Billing"
          status={
            trialEndsAt
              ? `${planName}, free trial · ends on ${day(trialEndsAt)}`
              : paid
                ? `${planName}, ${billing}${usage.interval === "month" && usage.resetsAt ? ` · renews on ${day(usage.resetsAt)}` : ""}`
                : "Free plan"
          }
        />
        {justPaid ? (
          <p className="text-sm leading-normal m-0" role="status">
            Payment received. Your plan is active within a minute.
          </p>
        ) : null}
        {trialEndsAt ? (
          <p className="text-sm leading-normal m-0" role="status" data-testid="billing-trial">
            Your free trial ends on {day(trialEndsAt)}. Your card is charged then; cancel before that day and you pay nothing.
          </p>
        ) : null}
        {start && !paid ? (
          <p className="text-sm leading-normal text-muted-foreground m-0" role="status" data-testid="billing-start">
            Start a 3-day free trial to open everything Ferreto found: $0 today, cancel anytime before it ends.
          </p>
        ) : null}

        <section className={cn(surface, "flex flex-wrap items-stretch gap-6")} data-testid="billing-plan" aria-labelledby="billing-plan-title">
          <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5">
            <span className="text-xs leading-snug text-muted-foreground">Your plan</span>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 id="billing-plan-title" className="m-0 text-xl font-semibold">
                {paid ? planName : "Free"}
              </h2>
              {paid ? (
                <span className={cn(chip, chipDot)} data-tone="ok">
                  Active
                </span>
              ) : null}
            </div>
            {paid ? (
              <p className="text-sm leading-normal text-muted-foreground m-0 tabular-nums">
                {[
                  // A price only from its catalogue row: no row, no number (cmo-review-2 S2.7).
                  current?.slug && current.interval === ownInterval
                    ? current.interval === "year"
                      ? `$${current.billedPrice} a year`
                      : current.interval === "quarter"
                        ? `$${current.billedPrice} every 3 months`
                        : `$${dollars(current.price)} a month`
                    : null,
                  usage.interval === "month" && usage.resetsAt ? `renews on ${day(usage.resetsAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
            <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ marginTop: "var(--sp-2)" }}>
              {!paid ? (
                <a href="#billing-plans" className={buttonVariants({ variant: "default" })}>
                  Upgrade to Pro
                </a>
              ) : null}
              {switchTo?.slug && switchTo.interval !== "month" ? <SwitchAnnual slug={switchTo.slug} billed={switchTo.billedPrice} term={switchTo.interval} /> : null}
              {hasPortal ? <BillingButton path="/api/v1/billing/portal" label="Manage or cancel subscription" className={buttonVariants({ variant: "outline" })} /> : null}
            </div>
            <p className="text-xs leading-snug text-muted-foreground m-0">Payments, invoices and cancelling are handled by Creem, our merchant of record.</p>
          </div>
          {paid ? (
            <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2 border-l pl-6 @max-[560px]/uip:border-t @max-[560px]/uip:border-l-0 @max-[560px]/uip:pt-4 @max-[560px]/uip:pl-0" data-testid="billing-usage">
              <span className="text-xs leading-snug text-muted-foreground">{usage.interval === "year" ? "This month of your year" : usage.interval === "quarter" ? "This month of your 3 months" : "This month"}</span>
              <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ alignItems: "baseline" }}>
                <span className="text-[32px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{usage.percent}%</span>
                <span className="text-sm leading-normal text-muted-foreground">of the fair-use allowance used</span>
              </div>
              <div
                className={cn(meter, "h-2 rounded data-[paused]:[&>span]:bg-destructive")}
                role="meter"
                aria-label="Fair-use allowance used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={usage.percent}
                data-paused={usage.paused ? "" : undefined}
              >
                <span style={{ width: `${usage.percent}%` }} />
              </div>
              {/* At 100% (wave 4 C2): what stopped and until when, what keeps working, the plans. Same lines as the banner. */}
              <p className="text-xs leading-snug text-muted-foreground m-0" data-testid={usage.paused ? "billing-usage-full" : undefined}>
                {usage.paused
                  ? `New scans and competitor research stop until ${usage.resetsAt ? day(usage.resetsAt) : "the allowance resets"}. The people already found, your drafts and your posts keep working.`
                  : usage.resetsAt
                    ? `Resets on ${day(usage.resetsAt)}.`
                    : "Resets each month."}
              </p>
              {usage.paused ? (
                <a href="#billing-plans" className={buttonVariants({ variant: "outline", size: "sm" })} style={{ alignSelf: "flex-start" }}>
                  See plans
                </a>
              ) : null}
            </div>
          ) : null}
        </section>

        {showOffer ? (
          <section id="billing-plans" className="up-billing" data-testid="billing-offer">
            <article aria-label="The usual way" className="up-usual">
              <h3>The usual way, by hand</h3>
              <ul>
                {USUAL_WAY.map((row) => (
                  <li key={row.who}>
                    {row.who}
                    <span>{row.cost}</span>
                  </li>
                ))}
              </ul>
              <p className="up-usual-total">Or one plan that searches, scores and drafts for you.</p>
            </article>
            <OfferCard monthly={monthlyOffer} prepaid={prepaidOffer} site={site} label={start ? "Start with Pro" : "Upgrade now"} />
          </section>
        ) : null}

        {showOffer ? null : (
          <section id="billing-plans" aria-labelledby="billing-plans-title" className="flex min-w-0 flex-col gap-3">
            <h2 id="billing-plans-title" className="m-0 text-[15.5px] font-semibold text-foreground">
              Plans
            </h2>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
              {/* A paid plan that cannot be bought right now is hidden: no "coming soon" (product rule). */}
              {shown.map((row) => {
                const isCurrent = row.id === planId;
                // A founder on a plan no longer sold (the year, after 2026-12-01) shares its id with the row on sale: the
                // card names their own plan and prints no price, since the row's price is not what they pay.
                const own = isCurrent && row.id !== "free" && ownInterval != null && row.interval !== ownInterval;
                const plan: SellablePlan = own
                  ? {
                      ...row,
                      name: ownInterval === "year" ? "Annual" : ownInterval === "quarter" ? "3 months" : "Monthly",
                      slug: undefined,
                      features: [`Everything in Monthly, billed ${ownInterval === "year" ? "once a year" : ownInterval === "quarter" ? "every 3 months" : "monthly"}`],
                    }
                  : row;
                // The current plan carries the mark (it was a grey line while Annual was highlighted, 28/11); "Recommended"
                // is for someone still choosing.
                const featured = !paid && plan.highlight && !isCurrent;
                return (
                  <article key={plan.id} className={cn(surface, "flex flex-col gap-2 data-[featured]:border-input [&_h3]:m-0 [&_h3]:text-[15.5px] [&_h3]:font-semibold [&>a]:self-start [&>button]:self-start")} data-active={isCurrent ? "" : undefined} data-featured={featured ? "" : undefined} aria-current={isCurrent ? "true" : undefined}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3>{plan.name}</h3>
                      {isCurrent ? (
                        <span className={chip} data-tone="accent">
                          Current plan
                        </span>
                      ) : featured ? (
                        <span className={chip}>Recommended</span>
                      ) : null}
                    </div>
                    {/* A paid plan's price comes only from its catalogue row: no row, no number (cmo-review-2 S2.7). */}
                    {plan.id === "free" || plan.slug ? (
                      <p className="m-0 [&_b]:text-[22px] [&_b]:font-semibold tabular-nums">
                        {plan.listPrice ? <del className="text-muted-foreground">${dollars(plan.listPrice)}</del> : null} <b>${dollars(plan.price)}</b>
                        <span className="text-muted-foreground"> / month</span>
                      </p>
                    ) : null}
                    {plan.interval !== "month" && plan.slug ? <span className="text-xs leading-snug text-muted-foreground tabular-nums">{billedLine(plan.interval, plan.billedPrice)}</span> : null}
                    <ul className="m-0 flex-auto pl-[18px] text-sm leading-relaxed text-muted-foreground">
                      {plan.features.map((feature) => (
                        <li key={feature}>{feature}</li>
                      ))}
                    </ul>
                    {isCurrent ? null : plan.slug && !paid ? (
                      <BillingButton path="/api/v1/billing/checkout" product={plan.slug} site={site} label={start ? `Start with ${plan.name}` : "Upgrade"} className={buttonVariants({ variant: "default" })} />
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {paid && packs.length > 0 ? (
          <section className="flex min-w-0 flex-col gap-3" id="billing-packs" aria-labelledby="billing-packs-title">
            <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ justifyContent: "space-between" }}>
              <h2 id="billing-packs-title" className="m-0 text-[15.5px] font-semibold text-foreground">
                More this month
              </h2>
              <span className="text-xs leading-snug text-muted-foreground">One-time, for paid plans</span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3">
              {packs.map((pack) => (
                <article key={pack.slug} className={cn(surface, "flex flex-col gap-2 data-[featured]:border-input [&_h3]:m-0 [&_h3]:text-[15.5px] [&_h3]:font-semibold [&>a]:self-start [&>button]:self-start")}>
                  <h3>{pack.credits} credits</h3>
                  <span className="text-sm leading-normal text-muted-foreground tabular-nums">
                    ${pack.price_cents / 100} · adds {pack.credits} credits to this month&apos;s allowance
                  </span>
                  <BillingButton path="/api/v1/billing/checkout" product={pack.slug} label="Buy" className={buttonVariants({ variant: "outline" })} />
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <section className={cn(surface, "overflow-hidden p-0")} data-testid="billing-payments" aria-labelledby="billing-payments-title">
          <div className={cn(surfaceHead, "px-4 pt-4 pb-0")}>
            <h2 id="billing-payments-title">Payments</h2>
          </div>
          {ledger.length === 0 ? <p className="text-sm leading-normal text-muted-foreground m-0 px-4 pt-0 pb-4">No payments yet.</p> : null}
          {ledger.length ? (
            <ul className="m-0 mt-3 list-none p-0 [&>li]:grid [&>li]:grid-cols-[140px_minmax(0,1fr)] [&>li]:items-baseline [&>li]:gap-3 [&>li]:border-t [&>li]:px-4 [&>li]:py-2.5 [&>li]:text-sm @max-[480px]/uip:[&>li]:grid-cols-1 @max-[480px]/uip:[&>li]:gap-0.5">
              {ledger.slice(0, 12).map((row) => (
                <li key={row.id}>
                  <span className="text-xs leading-snug text-muted-foreground tabular-nums">
                    <LocalTime iso={row.created_at} />
                  </span>
                  <span>{PAYMENT_LABEL[row.reason] ?? "Billing update"}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {paid ? (
          <section className={cn(surface, "flex min-w-0 flex-col gap-3")} data-testid="billing-cancel" aria-labelledby="billing-cancel-title">
            <h2 id="billing-cancel-title" className="m-0 text-[15.5px] font-semibold text-foreground">
              Cancel your plan
            </h2>
            {/* Creem's portal cancels at once (`subscription.canceled`, app/api/v1/billing/portal/route.ts): no "until" date to promise. */}
            <p className="text-sm leading-normal m-0">
              Cancelling ends your plan right away, and you are not charged again. Your Library, documents and drafts stay in your account if you come
              back.
            </p>
            {hasPortal ? (
              <BillingButton path="/api/v1/billing/portal" label="Cancel plan" className={buttonVariants({ variant: "destructive" })} />
            ) : (
              <p className="text-sm leading-normal text-muted-foreground m-0">
                To cancel, write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from your account email.
              </p>
            )}
          </section>
        ) : null}

        <p className="text-xs leading-snug text-muted-foreground m-0" data-testid="billing-support">
          Questions about a charge: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Refunds: see the <a href="/refund">refund policy</a>.
        </p>
      </div>
    </SettingsFrame>
  );
}
