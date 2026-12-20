"use client";

import Link from "next/link";
import { useState } from "react";

import { ApprovalCard, type DecideHandler } from "@/components/cards/ApprovalCard";
import { Chip, SampleTag } from "@/components/ui";
import { todayCountLine } from "@/lib/cmo/today";
import type { ApprovalCard as Card } from "@/lib/screens/approval-card";
import type { TodayData, TodayRowData } from "@/lib/screens/dashboard";

import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

const LEVEL_LABEL: Record<TodayRowData["level"], string | null> = { critical: "Critical", high: "High", normal: null };

/**
 * Puts `prompt` in the CMO chat's box once `focusChat` has focused it. The chat owns its draft; setting the value the
 * way a keystroke would makes React's `onChange` take it, so the founder sees the request and sends it themselves
 * (the chat then shows its price card as usual). Nothing is sent from here. The chat may still be opening (a drawer
 * on a phone), so this looks for the focused box for up to two seconds.
 */
export function fillChat(prompt: string): void {
  const started = Date.now();
  const attempt = () => {
    const area = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null;
    if (!area) {
      if (Date.now() - started < 2_000) window.setTimeout(attempt, 100);
      return;
    }
    if (area.value.trim()) return;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(area, prompt);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  };
  window.setTimeout(attempt, 50);
}

/**
 * Today (CMO review 3, 1.1): at most five rows above the full queue. A card row opens the card in place, with the
 * actions it has in the queue; a silent platform with no post waiting asks the CMO for one; setup and first-run rows
 * link to their page. "N of M done today" counts the cards decided today plus the rows still open.
 */
export function TodayBlock({
  today,
  cards,
  live,
  onDecide,
  onAsk,
}: {
  today: TodayData;
  cards: Card[];
  live: boolean;
  onDecide: DecideHandler;
  onAsk: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const count = todayCountLine(today);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const rows = today.rows;

  return (
    <section aria-labelledby="today-title" className="mb-4 flex flex-col gap-2" data-testid="today">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="today-title" className="m-0 flex flex-wrap items-center gap-2.5 text-[13px] font-semibold">
          <span className="inline-block size-1.5 flex-none rounded-full bg-success" aria-hidden="true" />
          Today
          {live ? null : <SampleTag />}
        </h2>
        {count ? (
          <span className="text-xs font-medium tracking-wide uppercase text-muted-foreground" data-testid="today-count">
            {count}
          </span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed p-3 text-muted-foreground" data-testid="today-empty">
          {today.done > 0 ? "You are done for today. Your team keeps working." : "Nothing needs you today. Your team keeps working."}
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col rounded-xl border bg-card p-0">
          {rows.map((row) => {
            const card = row.action.type === "card" ? byId.get(row.action.approvalId) : undefined;
            const level = LEVEL_LABEL[row.level];
            const isOpen = card !== undefined && open === row.id;
            return (
              <li key={row.id} className={cn("border-t px-3 py-2.5 first:border-t-0", row.level === "critical" && "shadow-[inset_3px_0_0_var(--danger)]")} data-testid="today-row" data-reason={row.reason}>
                <div className="flex items-center justify-between gap-3 max-[560px]:flex-col max-[560px]:items-stretch">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm [overflow-wrap:anywhere]">
                      {level ? <Chip tone={row.level === "critical" ? "stuck" : "waiting"}>{level}</Chip> : null}
                      {row.title}
                    </span>
                    {row.detail ? <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{row.detail}</span> : null}
                  </div>
                  {row.action.type === "card" ? (
                    card ? (
                      <button
                        type="button"
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : row.id)}
                      >
                        {isOpen ? "Close" : row.action.label}
                      </button>
                    ) : (
                      <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={`/app/inbox/${encodeURIComponent(row.action.approvalId)}`}>
                        {row.action.label}
                      </Link>
                    )
                  ) : row.action.type === "chat" ? (
                    <button
                      type="button"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                      onClick={() => {
                        onAsk();
                        if (row.action.type === "chat") fillChat(row.action.prompt);
                      }}
                    >
                      {row.action.label}
                    </button>
                  ) : (
                    <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={row.action.href}>
                      {row.action.label}
                    </Link>
                  )}
                </div>
                {isOpen && card ? (
                  <div className="mt-2.5">
                    <ApprovalCard card={card} sample={!live} onDecide={onDecide} open onToggle={() => setOpen(null)} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {today.more > 0 ? (
        <a href="#approval-queue" className="text-xs font-medium tracking-wide uppercase text-muted-foreground self-start" data-testid="today-more">
          {today.more} more waiting
        </a>
      ) : null}
    </section>
  );
}
