"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ApprovalCard, type DecideHandler } from "@/components/cards/ApprovalCard";
import { EmptyState, SampleTag } from "@/components/ui";
import type { ApprovalCard as Card } from "@/lib/screens/approval-card";
import { cardKey, cardSubject } from "@/lib/screens/card-subject";
import { DEPARTMENT_LABEL } from "@/lib/screens/common";
import type { DashboardScreen } from "@/lib/screens/dashboard";


/** The morning digest at the top of the queue: what waits (each opens its card), what went out, what is stuck. */
function Digest({ digest }: { digest: NonNullable<DashboardScreen["digest"]> }) {
  return (
    <details className="rounded-xl border bg-card [&>summary]:flex [&>summary]:min-h-9 [&>summary]:cursor-pointer [&>summary]:items-center [&>summary]:px-4" data-testid="digest">
      <summary>
        <span className="text-xs font-medium tracking-wide uppercase text-[11px] text-muted-foreground">Morning digest · {digest.dateLabel}</span>
      </summary>
      <div className="flex flex-col gap-2.5 px-4 pb-3.5 text-[13px] [&_ul]:mt-1 [&_ul]:mb-0 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-0.5 [&_ul]:pl-[18px]">
        {digest.waiting.length > 0 ? (
          <div>
            <b>Waiting on you</b>
            <ul>
              {digest.waiting.map((item) => (
                <li key={item.id}>
                  <Link href={`/app/inbox/${encodeURIComponent(item.id)}`}>{item.title}</Link> <span className="text-muted-foreground">· {DEPARTMENT_LABEL[item.department]}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {digest.wentOut.length > 0 ? (
          <div>
            <b>Went out</b>
            <ul>
              {digest.wentOut.map((item, index) => (
                <li key={index}>
                  {item.title} <span className="text-muted-foreground">· {item.where}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {digest.stuck.length > 0 ? (
          <div>
            <b>Stuck</b>
            <ul>
              {digest.stuck.map((item, index) => (
                <li key={index}>
                  {item.title} <span className="text-muted-foreground">· {DEPARTMENT_LABEL[item.department]}: {item.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** The only approval queue: one card open, the rest collapsed to their head and title. */
export function ApprovalQueue({
  cards,
  live,
  digest,
  onDecide,
}: {
  cards: Card[];
  live: boolean;
  digest: DashboardScreen["digest"];
  onDecide: DecideHandler;
}) {
  const [open, setOpen] = useState<string | null>(cards[0] ? cardSubject(cards[0]) : null);
  // A decided card leaves; the next one opens so the founder can keep going.
  useEffect(() => {
    if (open !== null && !cards.some((card) => cardSubject(card) === open)) setOpen(cards[0] ? cardSubject(cards[0]) : null);
  }, [cards, open]);
  const count = cards.filter((card) => card.status === "waiting").length;

  return (
    <aside aria-labelledby="wait-title" className="flex flex-col gap-1.5" data-testid="approval-queue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="wait-title" className="m-0 flex flex-wrap items-center gap-2.5 text-[13px] font-semibold">
          <span className="inline-block size-1.5 flex-none rounded-full bg-success" aria-hidden="true" />
          Everything waiting · <span data-testid="queue-count">{count}</span>
          {live ? null : <SampleTag />}
        </h2>
        <span className="text-xs text-muted-foreground">The only approval queue</span>
      </div>
      {digest ? <Digest digest={digest} /> : null}
      {cards.length === 0 ? (
        <EmptyState title="Nothing waits on you.">Your team keeps working. The next card lands here and in the morning email.</EmptyState>
      ) : (
        cards.map((card) => (
          <ApprovalCard
            key={cardKey(card)}
            framed
            card={card}
            sample={!live}
            onDecide={onDecide}
            open={cardSubject(card) === open}
            onToggle={() => setOpen(cardSubject(card) === open ? null : cardSubject(card))}
          />
        ))
      )}
    </aside>
  );
}
