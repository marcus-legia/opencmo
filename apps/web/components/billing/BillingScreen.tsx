"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { AddCredits } from "@/components/billing/AddCredits";
import { AutoTopUpCard } from "@/components/billing/AutoTopUpCard";
import { BillingButton } from "@/components/billing/BillingButton";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { LocalTime } from "@/components/LocalTime";
import { Badge } from "@/components/shadcn/badge";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/shadcn/table";
import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { PageHeader } from "@/components/today/PageHeader";
import { agentDayLabel, creditsText, dailyUse, daysOf, historyText, paceText, priceText, type CreditHistory, type Wallet, type WorkPrice } from "@/lib/billing/credits";
import { DEFAULT_SETTINGS } from "@/lib/outreach/view";
import { moneyText, type Payment, type Payments } from "@/lib/billing/payments";
import { SUPPORT_EMAIL } from "@/lib/site";
import { cn } from "@/lib/utils";

const H2 = "m-0 text-[15px] font-semibold tracking-tight";
const NOTE = "m-0 text-sm leading-relaxed text-muted-foreground";
const LINK = "text-foreground underline underline-offset-4";
const FIRST_LINES = 8;
const FIRST_PAYMENTS = 5;
const POLL_MS = 3_000;
/** Creem usually says so within seconds. Past this the page stops asking and says where to write. */
const POLL_FOR_MS = 90_000;
/** A payment this recent is the one the founder comes back from. */
const JUST_PAID_MS = 5 * 60_000;

/** Billing: what is left and how long it lasts, the payments, where the credits went, and what each piece of work costs. */
export function BillingScreen({ wallet: initial, postsPerDay, history, prices, payments, hasPortal }: { wallet: Wallet; postsPerDay: number; history: CreditHistory; prices: WorkPrice[]; payments: Payments; hasPortal: boolean }) {
  const shell = useOptionalShellState();
  // The shell reads the account again after a top-up; the page was rendered before it.
  const wallet = shell?.wallet ?? initial;
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const arrival = useArrival(wallet.balance, wallet.open, payments.payments[0]?.at);
  const days = daysOf(wallet.spendable, dailyUse(wallet, postsPerDay));
  const pace = paceText(wallet, postsPerDay);
  const most = history.usage[0]?.units ?? 0;
  const lines = all ? history.lines : history.lines.slice(0, FIRST_LINES);
  const person = wallet.prices.outreach_radar;

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-10 px-6 py-7 max-sm:gap-8 max-sm:px-4 max-sm:py-5" data-testid="billing">
      <div className="flex flex-col gap-4">
        <PageHeader title="Billing" className="mb-0" />
        {arrival ? (
          <p role="status" className="m-0 rounded-lg border bg-primary-wash px-4 py-3 text-sm leading-relaxed" data-testid="billing-arrival">
            {arrival === "waiting" ? (
              "Payment received. Your credits arrive within a minute."
            ) : arrival === "done" ? (
              "Your credits are here."
            ) : (
              <>
                Your payment is taking longer than usual to reach us. The credits are added on their own when it does. If they are not here in an hour, write to{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
                  {SUPPORT_EMAIL}
                </a>
                .
              </>
            )}
          </p>
        ) : null}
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

      {wallet.open ? <AutoTopUpCard key={`${payments.auto.enabled}${payments.auto.card}`} auto={payments.auto} onAddCredits={() => setOpen(true)} /> : null}

      {payments.payments.length ? <PaymentList payments={payments.payments} hasPortal={hasPortal} keepsCard={payments.auto.available} /> : null}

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
                <span className="text-right font-medium tabular-nums">{priceText(u.units)}</span>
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
                  <TableCell className="py-2.5 pl-0 whitespace-normal">
                    {line.label}
                    <span className="block text-[13px] text-muted-foreground tabular-nums sm:hidden">
                      <LocalTime iso={line.at} />
                    </span>
                  </TableCell>
                  <TableCell className="py-2.5 text-right text-muted-foreground tabular-nums max-sm:hidden">
                    <LocalTime iso={line.at} />
                  </TableCell>
                  <TableCell className={cn("w-24 py-2.5 pr-0 text-right font-medium tabular-nums", line.units > 0 && "text-success")}>
                    {historyText(line.units)}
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
              {prices.map((p) => {
                if (p.kind !== "email_agent_day") return <PriceRow key={p.kind} label={p.label} price={p.price} unit={p.unit} />;
                // The user's own number of emails a day; the list's price is for the number a new account starts with.
                const own = wallet.radarPerDay && person ? wallet.radarPerDay : null;
                return <PriceRow key={p.kind} label={agentDayLabel(own ?? DEFAULT_SETTINGS.perDay)} price={own && person ? person * own : p.price} unit={p.unit} />;
              })}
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
        {hasPortal && !payments.payments.length ? <PortalButton /> : null}
      </footer>
      <AddCredits open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/**
 * Back from checkout (`?paid=1`): asks for the account until the balance goes up, so the page never says "paid" next to
 * the old number. The credits themselves come from Creem's webhook, never from this address.
 */
function useArrival(balance: number, open: boolean, lastPaidAt: string | undefined): "waiting" | "done" | "late" | null {
  const router = useRouter();
  const { refreshAccount } = useShellAccount();
  const [state, setState] = useState<"waiting" | "done" | "late" | null>(null);
  const before = useRef<number | null>(null);
  useEffect(() => {
    // Read after mount: the server render cannot see the query. In demo mode the bar says the same.
    if (!open || new URLSearchParams(window.location.search).get("paid") !== "1") return;
    before.current = balance;
    setState("waiting");
    // Once: a reload of this page is not another payment.
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the balance on arrival, not every later one
  }, []);
  useEffect(() => {
    if (state !== "waiting") return;
    const ask = setInterval(() => {
      refreshAccount();
      router.refresh();
    }, POLL_MS);
    const stop = setTimeout(() => setState("late"), POLL_FOR_MS);
    return () => {
      clearInterval(ask);
      clearTimeout(stop);
    };
  }, [state, refreshAccount, router]);
  useEffect(() => {
    // The credits may have landed before this page opened: then the balance never moves, but the payment is listed.
    const listed = lastPaidAt !== undefined && Date.now() - Date.parse(lastPaidAt) < JUST_PAID_MS;
    if (state && state !== "done" && before.current !== null && (balance > before.current || listed)) {
      setState("done");
      router.refresh();
    }
  }, [state, balance, lastPaidAt, router]);
  return state;
}

function PaymentList({ payments, hasPortal, keepsCard }: { payments: Payment[]; hasPortal: boolean; keepsCard: boolean }) {
  const [all, setAll] = useState(false);
  return (
    <section className="flex flex-col gap-3" data-testid="billing-payments">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className={H2}>Payments</h2>
        {hasPortal ? <PortalButton /> : null}
      </div>
      <Table>
        <TableBody>
          {(all ? payments : payments.slice(0, FIRST_PAYMENTS)).map((p) => (
            <TableRow key={p.id}>
              <TableCell className="py-2.5 pl-0 text-muted-foreground tabular-nums">
                <LocalTime iso={p.at} />
              </TableCell>
              <TableCell className="py-2.5 whitespace-normal">
                <span className="flex flex-wrap gap-1.5">
                  {p.auto ? <Badge variant="outline">Automatic</Badge> : null}
                  {p.refunded >= p.cents ? <Badge variant="outline">Refunded</Badge> : p.refunded > 0 ? <Badge variant="outline">{moneyText(p.refunded, p.currency)} refunded</Badge> : null}
                </span>
              </TableCell>
              <TableCell className="w-24 py-2.5 pr-0 text-right font-medium tabular-nums">{moneyText(p.cents, p.currency)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {payments.length > FIRST_PAYMENTS ? (
        <Button variant="ghost" size="sm" className="self-start" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show more"}
        </Button>
      ) : null}
      <p className={NOTE}>{keepsCard ? "Creem takes the payment and keeps your card." : "Creem takes the payment."} Ferreto never sees your card number.</p>
    </section>
  );
}

/** Creem's own page: every invoice, with the company name and address the founder adds. */
function PortalButton() {
  return (
    <span data-demo="ok">
      <BillingButton path="/api/v1/billing/portal" label="Invoices" className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")} />
    </span>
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
