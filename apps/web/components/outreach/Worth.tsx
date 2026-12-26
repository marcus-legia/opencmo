"use client";

import { useEffect, useId, useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { priceLabel, priceText } from "@/lib/billing/credits";
import { CURRENCIES, CURRENCY_SIGN, moneyList, moneyText, parseWorth, pricedLine, type Currency, type Money, type Numbers } from "@/lib/outreach/numbers";
import { cn } from "@/lib/utils";

/**
 * Won: what the customer is worth, in the founder's own number. Left empty it is won all the same. The same form
 * changes the amount later.
 */
export function WorthForm({
  worth,
  currency,
  busy,
  save,
  cancel,
  submit,
}: {
  worth: Money | null;
  /** The currency they used last. */
  currency: Currency;
  busy: boolean;
  save: (worth: Money | null) => void;
  cancel: () => void;
  submit: string;
}) {
  const id = useId();
  const [text, setText] = useState(worth ? (worth.cents / 100).toString() : "");
  const [unit, setUnit] = useState<Currency>(worth?.currency ?? currency);
  const cents = text.trim() ? parseWorth(text) : null;
  const wrong = text.trim() !== "" && cents === null;
  return (
    <form
      className="flex animate-rise flex-col gap-2"
      data-testid="worth-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!wrong) save(cents === null ? null : { cents, currency: unit });
      }}
    >
      <Label htmlFor={id}>What is this customer worth to you?</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={unit} onValueChange={(v) => setUnit(v as Currency)}>
          <SelectTrigger size="sm" className="w-[92px]" aria-label="Currency" data-testid="worth-currency">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CURRENCIES.map((c) => (
              <SelectItem key={c} value={c}>
                {CURRENCY_SIGN[c]} {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          id={id}
          autoFocus
          inputMode="decimal"
          autoComplete="off"
          placeholder="2,400"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={wrong || undefined}
          aria-describedby={`${id}-hint`}
          className="h-8 w-[130px] tabular-nums"
          data-testid="worth-amount"
        />
        <Button type="submit" size="sm" disabled={busy || wrong} data-testid="worth-save">
          {submit}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={cancel}>
          Cancel
        </Button>
      </div>
      <p id={`${id}-hint`} className={cn("m-0 text-[13px] text-muted-foreground", wrong && "text-destructive")} role={wrong ? "alert" : undefined}>
        {wrong ? "Write it as a number, like 2,400 or 2400.50." : "The deal, or what they pay you in a year. Only you see it, and you can leave it empty."}
      </p>
    </form>
  );
}

/** What came back beside what it took: the founder's own amounts, and the credits the ledger says the agent used. */
export function Earned({
  total,
  when,
  className,
  added = null,
}: {
  total: Numbers["total"];
  when: string;
  className?: string;
  /** Just won: the total counts up by this. */
  added?: Money | null;
}) {
  if (total.earned.length === 0) return null;
  const partial = pricedLine(total);
  return (
    <div className={className} data-testid="earned">
      <dl className="m-0 flex flex-wrap gap-x-10 gap-y-4">
        <div>
          <dt className="text-[13px] text-muted-foreground">Customers you won with Ferreto</dt>
          <dd className="m-0 text-3xl leading-tight font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]" data-testid="earned-money">
            {added ? <CountUp all={total.earned} added={added} /> : moneyList(total.earned)}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted-foreground">The Email agent used</dt>
          <dd className="m-0 text-3xl leading-tight font-semibold tracking-tight text-muted-foreground tabular-nums" data-testid="earned-spent">
            ${priceText(total.spent) === "0" ? "0" : priceText(total.spent)}
          </dd>
          <dd className="m-0 text-[13px] text-muted-foreground">{total.spent > 0 ? priceLabel(total.spent) : "no credits"}</dd>
        </div>
      </dl>
      <p className="m-0 mt-2 text-[13px] text-muted-foreground">
        {when} {partial}
      </p>
    </div>
  );
}

const COUNT_MS = 1_100;
/** Counting starts as the card that carries it lands (`Flip`). */
const COUNT_AFTER_MS = 900;

/** The total rising from what it was to what it is, in the currency that was added; the others stand still. */
function CountUp({ all, added }: { all: Money[]; added: Money }) {
  const [part, setPart] = useState(() => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0));
  useEffect(() => {
    if (part === 1) return;
    let frame = 0;
    const from = performance.now() + COUNT_AFTER_MS;
    const step = (t: number) => {
      const x = Math.min(1, Math.max(0, (t - from) / COUNT_MS));
      setPart(1 - (1 - x) ** 3);
      if (x < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Whole units while it moves; the exact amount once it lands.
  const text = all.map((m) => (m.currency !== added.currency || part === 1 ? moneyText(m) : moneyText({ ...m, cents: Math.round((m.cents - added.cents * (1 - part)) / 100) * 100 })));
  return <>{text.join(" and ")}</>;
}
