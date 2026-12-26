"use client";

import Link from "next/link";
import { useState } from "react";

import { AddCredits } from "@/components/billing/AddCredits";
import { BillingButton } from "@/components/billing/BillingButton";
import { LocalTime } from "@/components/LocalTime";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/shadcn/table";
import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { PageHeader } from "@/components/today/PageHeader";
import { creditsText, dailyUse, daysOf, paceText, priceText, type CreditHistory, type Wallet, type WorkPrice } from "@/lib/billing/credits";
import { SUPPORT_EMAIL } from "@/lib/site";
import { cn } from "@/lib/utils";

const H2 = "m-0 text-[15px] font-semibold tracking-tight";
const NOTE = "m-0 text-sm leading-relaxed text-muted-foreground";
const LINK = "text-foreground underline underline-offset-4";
const FIRST_LINES = 8;

/** Billing: what is left and how long it lasts, where the credits went, and what each piece of work costs. */
export function BillingScreen({ wallet: initial, postsPerDay, history, prices, hasPortal }: { wallet: Wallet; postsPerDay: number; history: CreditHistory; prices: WorkPrice[]; hasPortal: boolean }) {
  const shell = useOptionalShellState();
  // The shell reads the account again after a top-up; the page was rendered before it.
  const wallet = shell?.wallet ?? initial;
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const days = daysOf(wallet.spendable, dailyUse(wallet, postsPerDay));
  const pace = paceText(wallet, postsPerDay);
  const most = history.usage[0]?.units ?? 0;
  const lines = all ? history.lines : history.lines.slice(0, FIRST_LINES);
  const person = wallet.prices.outreach_radar;

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-10 px-6 py-7 max-sm:gap-8 max-sm:px-4 max-sm:py-5" data-testid="billing">
      <div className="flex flex-col gap-4">
        <PageHeader title="Billing" className="mb-0" />
        <Card className="gap-0 overflow-hidden py-0">
          <div className="flex items-end justify-between gap-6 px-6 py-6 max-sm:flex-col max-sm:items-stretch max-sm:px-5">
            <div className="flex min-w-0 flex-col gap-1.5">
              {wallet.open ? (
                <>
                  <span className="text-sm text-muted-foreground">Credits left</span>
                  <span className="text-[44px] leading-none font-semibold tracking-tight tabular-nums" data-testid="billing-balance">
                    {creditsText(wallet.balance)}
                  </span>
                  <span className={cn(NOTE, "mt-1")} data-testid="billing-days">
                    {wallet.out
                      ? "Your work is safe. Reading, editing and posts you approved keep working."
                      : days
                        ? `About ${days} ${days === 1 ? "day" : "days"} with ${pace}.`
                        : "Nothing uses them right now."}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[28px] leading-tight font-semibold tracking-tight max-sm:text-2xl">Just $10 to start. No subscription.</span>
                  <span className={NOTE}>Everything Ferreto found and wrote is already here, ready to use.</span>
                </>
              )}
            </div>
            <Button size="lg" onClick={() => setOpen(true)} data-demo="ok" data-testid="billing-add">
              Add credits
            </Button>
          </div>
          {wallet.open && wallet.reserve > 0 ? (
            <p className={cn(NOTE, "border-t bg-muted/40 px-6 py-3.5 max-sm:px-5")} data-testid="billing-reserve">
              {creditsText(wallet.reserve)} of them stay aside for your connected {wallet.accounts === 1 ? "account" : "accounts"}, so posts you scheduled still go out.
            </p>
          ) : null}
          {wallet.released > 0 ? (
            <p className={cn(NOTE, "border-t bg-warning-wash px-6 py-3.5 text-foreground max-sm:px-5")}>
              {wallet.released === 1 ? "An account was" : `${wallet.released} accounts were`} disconnected when the credits ran out. Add credits, then{" "}
              <Link href="/app/settings" className={LINK}>
                connect {wallet.released === 1 ? "it" : "them"} again
              </Link>
              .
            </p>
          ) : null}
        </Card>
      </div>

      {history.usage.length ? (
        <section className="flex flex-col gap-4" data-testid="billing-usage">
          <h2 className={H2}>Last 30 days</h2>
          <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
            {history.usage.map((u) => (
              <li key={u.work} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_64px] items-center gap-4 text-sm max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-4 max-sm:gap-y-1.5">
                <span>{u.work}</span>
                <span className="h-2 overflow-hidden rounded-full bg-muted max-sm:order-3 max-sm:col-span-2" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (u.units / most) * 100)}%` }} />
                </span>
                <span className="text-right font-medium tabular-nums">{creditsText(u.units)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {history.lines.length ? (
        <section className="flex flex-col gap-3" data-testid="billing-history">
          <h2 className={H2}>History</h2>
          <Table>
            <TableBody>
              {lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell className="py-2.5 pl-0 whitespace-normal">{line.label}</TableCell>
                  <TableCell className="py-2.5 text-right text-muted-foreground tabular-nums">
                    <LocalTime iso={line.at} />
                  </TableCell>
                  <TableCell className={cn("w-24 py-2.5 pr-0 text-right font-medium tabular-nums", line.units > 0 && "text-success")}>
                    {line.units > 0 ? `+${creditsText(line.units, 3)}` : creditsText(-line.units, 3)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {history.lines.length > FIRST_LINES ? (
            <Button variant="ghost" size="sm" className="self-start" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show more"}
            </Button>
          ) : null}
        </section>
      ) : null}

      {prices.length ? (
        <section id="prices" className="flex scroll-mt-24 flex-col gap-3" data-testid="billing-prices">
          <div className="flex flex-col gap-1">
            <h2 className={H2}>Prices</h2>
            <p className={NOTE}>1 credit is $1. Work that fails is given back.</p>
          </div>
          <Table>
            <TableBody>
              {prices.map((p) => (
                <PriceRow key={p.kind} label={p.label} price={p.kind === "email_agent_day" && wallet.radarPerDay && person ? person * wallet.radarPerDay : p.price} unit={p.unit} />
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-5 text-sm text-muted-foreground">
        <span>
          Credits do not expire. Unused credits are <Link href="/refund" className={LINK}>refunded</Link> within 7 days: write to{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK} data-demo="ok">
            {SUPPORT_EMAIL}
          </a>
          .
        </span>
        {hasPortal ? (
          <span data-demo="ok">
            <BillingButton path="/api/v1/billing/portal" label="Receipts" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")} />
          </span>
        ) : null}
      </footer>
      <AddCredits open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function PriceRow({ label, price, unit }: { label: string; price: number; unit: string }) {
  return (
    <TableRow>
      <TableCell className="py-2.5 pl-0 whitespace-normal">{label}</TableCell>
      <TableCell className="py-2.5 pr-0 text-right tabular-nums">
        <span className="font-medium">{priceText(price)}</span> <span className="text-muted-foreground">a {unit}</span>
      </TableCell>
    </TableRow>
  );
}
