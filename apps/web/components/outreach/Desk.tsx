"use client";

import type { ReactNode } from "react";

import { cardSurfaceClassName } from "@/components/shadcn/card";
import { CompanyLogo } from "@/components/today/company-logo";
import { Count } from "@/components/today/motion";
import { cn } from "@/lib/utils";

/**
 * The Email agent's desk, shared by Drafts and Replies: who is on the list on the left, the one that is open on the
 * right, both in one surface, as a mail app lays them out. When the column is narrow the open one comes first and the
 * list follows it. The card never clips its overflow: the open one's action bar sticks to the bottom of the window.
 */
export function Desk({ head, list, children }: { head: ReactNode; list: ReactNode | null; children: ReactNode }) {
  return (
    <div className={cn(cardSurfaceClassName, "min-w-0")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b px-2 max-sm:px-1">{head}</div>
      <div className={cn("grid items-stretch", list && "@min-[780px]:grid-cols-[300px_minmax(0,1fr)]")}>
        {list ? (
          <div className="order-2 border-t @min-[780px]:order-1 @min-[780px]:border-t-0 @min-[780px]:border-r">
            <div data-demo="ok" className="@min-[780px]:sticky @min-[780px]:top-0 @min-[780px]:max-h-[calc(100vh-48px)] @min-[780px]:overflow-auto">{list}</div>
          </div>
        ) : null}
        <div className="order-1 min-w-0 @min-[780px]:order-2">{children}</div>
      </div>
    </div>
  );
}

/** Which people: a row of names on the desk's top edge, each with how many. */
export function DeskTabs<T extends string>({
  label,
  tabs,
  current,
  choose,
  testId,
}: {
  label: string;
  tabs: { id: T; label: string; count: number }[];
  current: T;
  choose: (tab: T) => void;
  /** Each tab's test id is this and its own id. */
  testId: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex min-w-0 overflow-x-auto [scrollbar-width:none]">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={current === t.id}
          data-testid={`${testId}-${t.id}`}
          onClick={() => choose(t.id)}
          className={cn(
            "relative inline-flex h-12 shrink-0 items-center gap-1.5 border-0 bg-transparent px-3 text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]",
            "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-transparent after:content-['']",
            current === t.id && "font-semibold text-foreground after:bg-primary",
          )}
        >
          {t.label}
          <Count value={t.count} className="text-[13px] font-normal text-muted-foreground" />
        </button>
      ))}
    </div>
  );
}

/** One person or conversation on the list: the business, and the line that says why it matters. */
export function DeskRow({
  n,
  name,
  site,
  line,
  mark,
  open,
  onOpen,
  testId,
}: {
  n: number;
  name: string;
  site: string;
  line: string;
  mark?: ReactNode;
  open: boolean;
  onOpen: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={open ? "true" : undefined}
      // Opening one only shows it, so demo mode allows it.
      data-demo="ok"
      data-testid={testId}
      className={cn(
        "flex w-full items-start gap-3 border-0 bg-transparent px-4 py-3 text-left text-foreground transition-colors outline-none hover:bg-accent/60 focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]",
        open && "bg-primary-wash hover:bg-primary-wash",
      )}
    >
      <CompanyLogo name={name} site={site} size={28} />
      <span className="flex min-w-0 flex-auto flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-auto truncate text-sm font-semibold">{name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">#{n}</span>
        </span>
        {line ? <span className="line-clamp-2 text-[13px] leading-snug text-muted-foreground">{line}</span> : null}
        {mark ? <span className="mt-1">{mark}</span> : null}
      </span>
    </button>
  );
}

/** Nothing to open. */
export function DeskEmpty({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <p className="m-0 mx-auto max-w-[46ch] px-6 py-16 text-center text-sm text-balance text-muted-foreground" data-testid={testId}>
      {children}
    </p>
  );
}

/** Who the open one is: the logo, the name, and a quiet line under it. */
export function DeskHeader({ n, name, site, title, children }: { n: number; name: string; site: string; title: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 px-6 pt-6 max-sm:px-4 max-sm:pt-5">
      <CompanyLogo name={name} site={site} size={44} />
      <div className="min-w-0 flex-auto">
        <h2 className="m-0 text-xl leading-snug font-semibold tracking-tight text-balance [overflow-wrap:anywhere]">{title}</h2>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">{children}</div>
      </div>
      <span className="shrink-0 pt-1 text-[13px] text-muted-foreground tabular-nums">#{n}</span>
    </div>
  );
}

/** The open one's actions: always in reach at the bottom of the window, however long the email is. */
export const DESK_ACTIONS =
  "sticky bottom-0 z-[1] rounded-b-xl border-t bg-card px-6 py-3.5 @min-[780px]:rounded-bl-none max-sm:px-4 max-sm:pb-[calc(14px+env(safe-area-inset-bottom))]";

/** An email on the desk, drawn as a sheet: its address, its subject, its words. */
export const SHEET = "overflow-hidden rounded-lg border bg-card transition-colors focus-within:border-ring";
export const SHEET_LINE = "flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 text-sm";
export const SHEET_FIELD =
  "rounded-none border-0 bg-transparent px-0 shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent";
