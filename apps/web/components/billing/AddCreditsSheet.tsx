"use client";

import { useEffect, useState } from "react";

import { BillingButton } from "@/components/billing/BillingButton";
import { api } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { RadioGroup, RadioGroupItem } from "@/components/shadcn/radio-group";
import { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/shadcn/sheet";
import { agentDayLabel, dailyUse, daysOf, paceText, priceText, type TopUpOffer } from "@/lib/billing/credits";
import { SUPPORT_EMAIL } from "@/lib/site";
import { cn } from "@/lib/utils";

/**
 * The one place that asks for money (owner, 2026-12-23): demo mode's bar, an action that needs credits, and Billing all
 * open it. Four one-time amounts from the catalogue, the smallest chosen, and how long it lasts
 * at this account's own pace, never a made-up one.
 */
export function AddCreditsSheet({ open, onClose, action }: { open: boolean; onClose: () => void; action?: string }) {
  const [offer, setOffer] = useState<TopUpOffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    api<TopUpOffer>("/billing/topups")
      .then((next) => live && setOffer(next))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open]);

  const chosen = offer?.topups.find((t) => t.slug === picked) ?? offer?.topups[0];

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent aria-describedby={undefined} data-testid="add-credits" data-demo="ok">
        <SheetHeader>
          <SheetTitle className="flex-auto text-base">{action ? `Add credits to ${action}` : "Add credits"}</SheetTitle>
          <SheetClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close">
              <Icon name="x" size={16} />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="flex min-h-0 flex-auto flex-col gap-5 overflow-auto px-4 py-5">
          <p className="m-0 text-xl leading-snug font-semibold tracking-tight">
            Just ${offer?.topups[0]?.dollars ?? 10} to start.
            <br />
            No subscription.
          </p>
          {chosen && offer ? (
            <>
              <RadioGroup value={chosen.slug} onValueChange={setPicked} aria-label="Amount" className="grid-cols-2 gap-2">
                {offer.topups.map((t) => (
                  <label
                    key={t.slug}
                    className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border bg-background px-3.5 py-2.5 transition-colors hover:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50", t.slug === chosen.slug && "border-primary bg-primary/5 hover:bg-primary/5")}
                  >
                    <RadioGroupItem value={t.slug} data-testid={`topup-${t.dollars}`} />
                    <span className="text-lg font-semibold tabular-nums">${t.dollars}</span>
                  </label>
                ))}
              </RadioGroup>
              <Pace offer={offer} credits={chosen.credits} dollars={chosen.dollars} />
            </>
          ) : failed || offer ? (
            <p role="alert" className="m-0 text-sm text-muted-foreground">
              The amounts could not be loaded. Try again in a minute, or write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">Loading…</p>
          )}
        </div>
        {chosen ? (
          <SheetFooter className="flex-col gap-2.5 py-4">
            <BillingButton path="/api/v1/billing/checkout" product={chosen.slug} label={`Add $${chosen.dollars}`} className={cn(buttonVariants({ size: "lg" }), "w-full")} />
            <p className="m-0 text-center text-xs leading-normal text-muted-foreground">One payment, through Creem. Unused credits are refunded within 7 days.</p>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** What the amount covers. An account with nothing connected yet reads the smallest real setup: one account, a post a day. */
function Pace({ offer, credits, dollars }: { offer: TopUpOffer; credits: number; dollars: number }) {
  const { wallet } = offer;
  const none = wallet.accounts === 0;
  const pace = { ...wallet, accounts: none ? 1 : wallet.accounts };
  const posts = none ? 1 : offer.postsPerDay;
  const days = daysOf(credits, dailyUse(pace, posts));
  const { post_draft: post, account_day: account, outreach_radar: person } = wallet.prices;
  const lines = [
    post ? { what: "A post", cost: priceText(post) } : null,
    account ? { what: "A connected account", cost: `${priceText(account)} a day` } : null,
    wallet.radarPerDay && person ? { what: agentDayLabel(wallet.radarPerDay), cost: priceText(person * wallet.radarPerDay) } : null,
  ].filter((line): line is { what: string; cost: string } => line !== null);
  return (
    <div className="flex flex-col gap-4">
      {days ? (
        <p className="m-0 text-sm leading-relaxed" data-testid="topup-days">
          With {paceText(pace, posts)}, ${dollars} lasts <b className="font-semibold">about {days} {days === 1 ? "day" : "days"}</b>.
        </p>
      ) : null}
      <dl className="m-0 flex flex-col text-sm">
        {lines.map((line) => (
          <div key={line.what} className="flex items-baseline justify-between gap-4 border-t py-2.5">
            <dt className="text-muted-foreground">{line.what}</dt>
            <dd className="m-0 font-medium tabular-nums">{line.cost}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 border-t pt-2.5">
          <dt className="text-xs text-muted-foreground">1 credit is $1.</dt>
          <dd className="m-0">
            <a href="/app/billing#prices" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
              See all prices
            </a>
          </dd>
        </div>
      </dl>
    </div>
  );
}
