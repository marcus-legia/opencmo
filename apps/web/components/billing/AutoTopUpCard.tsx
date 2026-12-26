"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { moneyText, stoppedText, type AutoTopUp } from "@/lib/billing/payments";

const NOTE = "m-0 text-sm leading-relaxed text-muted-foreground";
/** The first suggestion covers a few top-ups a month: enough not to stop the work, little enough not to surprise. */
const CAP_TIMES = 3;

/**
 * Automatic top-ups (owner, 2026-12-26). Off until the founder reads the three numbers in one sentence and presses the
 * button under it: that press is the yes we keep (`auto_topups.agreed_at`). Creem holds the card; paying with another
 * one replaces it. Not shown at all until Creem saves cards for the store.
 */
export function AutoTopUpCard({ auto, onAddCredits }: { auto: AutoTopUp; onAddCredits: () => void }) {
  const router = useRouter();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = auto.amounts.find((n) => n >= 20) ?? auto.amounts[0] ?? 20;
  const [dollars, setDollars] = useState(auto.dollars && auto.amounts.includes(auto.dollars) ? auto.dollars : first);
  const [below, setBelow] = useState(String(auto.below ?? 5));
  const [cap, setCap] = useState(String(auto.cap ?? first * CAP_TIMES));

  if (!auto.available) return null;

  const line = Number(below);
  const most = Number(cap);
  const wrong =
    line < 1 || line > 100 ? "Choose a balance from $1 to $100." : most < dollars || most > 2000 ? `Choose a monthly limit from $${dollars} to $2,000.` : null;

  async function save(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api("/billing/auto-topup", jsonBody(body, "PUT"));
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3" data-testid="auto-topup" data-state={auto.enabled ? "on" : "off"}>
      <h2 className="m-0 text-[15px] font-semibold tracking-tight">Automatic top-ups</h2>
      <Card className="gap-4 px-6 py-5 max-sm:px-5">
        {auto.stopped && !auto.enabled ? (
          <p role="status" className="m-0 text-sm leading-relaxed" data-testid="auto-topup-stopped">
            {stoppedText(auto.stopped)}
          </p>
        ) : null}
        {!auto.card ? (
          <>
            <p className={NOTE}>Add credits once by card, with the email of this account, then choose here when to add more and how much a month at most.</p>
            <Button variant="outline" className="self-start" onClick={onAddCredits}>
              Add credits
            </Button>
          </>
        ) : auto.enabled && !editing ? (
          <>
            <div className="flex flex-col gap-1">
              <p className="m-0 text-sm font-medium">
                Under ${auto.below}, add ${auto.dollars} from your saved card.
              </p>
              <p className={NOTE} data-testid="auto-topup-month">
                {moneyText(auto.month).replace(/\.00$/, "")} of ${auto.cap} used this month.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setEditing(true)}>
                Change
              </Button>
              <Button variant="outline" onClick={onAddCredits}>
                Use another card
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => save({ enabled: false })}>
                Turn off
              </Button>
            </div>
            <p className="m-0 text-xs leading-normal text-muted-foreground">To use another card, add credits with it. It replaces the saved one.</p>
          </>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!wrong) void save({ enabled: true, dollars, below: line, cap: most });
            }}
          >
            <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
              <Money id={`${id}-below`} label="When credits go under" value={below} onChange={setBelow} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-add`}>Add</Label>
                <Select value={String(dollars)} onValueChange={(next) => setDollars(Number(next))}>
                  <SelectTrigger id={`${id}-add`} className="w-full tabular-nums">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {auto.amounts.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        ${n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Money id={`${id}-cap`} label="At most, each month" value={cap} onChange={setCap} />
            </div>
            <p className={NOTE} data-testid="auto-topup-terms">
              {wrong ??
                `Each time your credits go under $${line}, Creem charges your saved card $${dollars}, plus tax where it applies. Once a day at most, and never more than $${most} a month before tax. You get an email each time and can turn it off here.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="outline" disabled={busy || wrong !== null}>
                {editing ? "Save" : "Turn on automatic top-ups"}
              </Button>
              {editing ? (
                <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              ) : null}
            </div>
          </form>
        )}
        {error ? (
          <p role="alert" className="m-0 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </Card>
    </section>
  );
}

function Money({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <span className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground" aria-hidden="true">
          $
        </span>
        <Input id={id} inputMode="numeric" className="pl-7 tabular-nums" value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 4))} />
      </span>
    </div>
  );
}
