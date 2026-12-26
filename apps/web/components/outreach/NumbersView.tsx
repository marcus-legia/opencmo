"use client";

import Link from "next/link";
import { useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import {
  NUMBER_WINDOW_LABEL,
  NUMBER_WINDOWS,
  percent,
  reasonLine,
  unclearWarning,
  weightLabel,
  type NumberWindow,
} from "@/lib/outreach/numbers";
import type { RadarView } from "@/lib/outreach/view";
import { cn } from "@/lib/utils";

import { Earned } from "./Worth";

/**
 * Numbers (cold outreach spec 07): per zone, what came of the first emails sent in the window. Counts follow the people
 * whose first email went out in it, so a reply that comes later still counts for the zone it came from.
 */
export function NumbersView({ view }: { view: RadarView }) {
  const [win, setWin] = useState<NumberWindow>("30");
  const n = view.numbers[win];
  const t = n.total;
  const warning = unclearWarning(view.numbers["30"]);
  const reasons = reasonLine(t.reasons);
  const stats: { label: string; value: number; rate?: string }[] = [
    { label: "Sent", value: t.sent },
    { label: "Replied", value: t.replied, rate: percent(t.replied, t.sent) },
    { label: "Won", value: t.won },
    { label: "Said no", value: t.saidNo, rate: percent(t.saidNo, t.sent) },
    { label: "Bounced", value: t.bounced, rate: percent(t.bounced, t.sent) },
    { label: "Not a fit", value: t.notFit },
  ];

  return (
    <div className="flex max-w-[960px] min-w-0 flex-col gap-4">
      <div
        role="tablist"
        aria-label="Which emails"
        className="inline-flex h-9 w-fit items-center rounded-lg bg-muted p-[3px]"
        data-testid="numbers-windows"
      >
        {NUMBER_WINDOWS.map((w) => (
          <button
            key={w}
            type="button"
            role="tab"
            aria-selected={win === w}
            data-testid={`numbers-window-${w}`}
            onClick={() => setWin(w)}
            className={cn(
              "inline-flex h-full items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground",
              "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              win === w && "bg-background text-foreground shadow-sm",
            )}
          >
            {NUMBER_WINDOW_LABEL[w]}
          </button>
        ))}
      </div>

      {warning ? (
        <p
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm"
          role="status"
          data-testid="numbers-unclear-warning"
        >
          {warning}
        </p>
      ) : null}

      {t.earned.length > 0 ? (
        <Card>
          <CardContent>
            <Earned
              total={t}
              when={win === "30" ? "Won in the last 30 days, by the amounts you entered." : "All customers so far, by the amounts you entered."}
            />
          </CardContent>
        </Card>
      ) : t.won > 0 ? (
        <p className="m-0 text-sm text-muted-foreground" data-testid="earned-ask">
          You won {t.won} {t.won === 1 ? "customer" : "customers"}. Add what they are worth in{" "}
          <Link href="/app/agents/email/replies?tab=closed" className="underline underline-offset-2">
            Replies
          </Link>{" "}
          to see it beside the credits you used.
        </p>
      ) : null}

      <Card data-testid="numbers-total">
        <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-6">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">{s.label}</span>
              <span className="font-mono text-2xl tabular-nums">{s.value}</span>
              {s.rate ? (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {s.rate}
                </span>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>

      {t.sent === 0 && t.notFit === 0 ? (
        <Card>
          <CardContent
            className="py-8 text-center text-sm text-muted-foreground"
            data-testid="numbers-empty"
          >
            {win === "30"
              ? "Nothing sent in the last 30 days. Numbers show up once your first emails go out."
              : "Numbers show up once your first emails go out."}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>By zone</CardTitle>
            <CardDescription>
              The radar looks more where people write back, and less where
              nobody does or you mark people Not a fit. It never stops looking
              in a zone you keep on.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table data-testid="numbers-zones">
              <TableHeader>
                <TableRow>
                  <TableHead>Zone</TableHead>
                  <TableHead className="text-right">Found</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Replied</TableHead>
                  <TableHead className="text-right">Said no</TableHead>
                  <TableHead className="text-right">Bounced</TableHead>
                  <TableHead className="text-right">Not a fit</TableHead>
                  <TableHead>Radar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {n.zones.map((z) => (
                  <TableRow key={z.id ?? "removed"} data-testid="numbers-zone">
                    <TableCell className="max-w-[220px] truncate font-medium">
                      {z.who ?? "Added by you, or a zone you removed"}
                    </TableCell>
                    <Num v={z.found} />
                    <Num v={z.sent} />
                    <Num v={z.replied} rate={percent(z.replied, z.sent)} />
                    <Num v={z.saidNo} />
                    <Num v={z.bounced} />
                    <Num v={z.notFit} />
                    <TableCell>
                      {weightLabel(z) ? (
                        <Badge variant="outline" data-testid="numbers-weight">
                          {weightLabel(z)}
                        </Badge>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>All zones</TableCell>
                  <Num v={t.found} />
                  <Num v={t.sent} />
                  <Num v={t.replied} rate={percent(t.replied, t.sent)} />
                  <Num v={t.saidNo} />
                  <Num v={t.bounced} />
                  <Num v={t.notFit} />
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      )}

      <div
        className="flex flex-col gap-1 text-sm text-muted-foreground"
        data-testid="numbers-notes"
      >
        <p>
          Sure addresses: {t.sure.sent} sent, {t.sure.bounced} bounced
          {t.sure.sent ? ` (${percent(t.sure.bounced, t.sure.sent)})` : ""}.
          Unclear: {t.unclear.sent} sent, {t.unclear.bounced} bounced
          {t.unclear.sent
            ? ` (${percent(t.unclear.bounced, t.unclear.sent)})`
            : ""}
          .
        </p>
        {reasons ? <p>{reasons}</p> : null}
      </div>
    </div>
  );
}

function Num({ v, rate }: { v: number; rate?: string }) {
  return (
    <TableCell className="text-right font-mono tabular-nums">
      {v}
      {rate ? (
        <span className="ml-1.5 text-xs text-muted-foreground">{rate}</span>
      ) : null}
    </TableCell>
  );
}
