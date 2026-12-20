"use client";

import { useEffect, useState } from "react";

import { OPEN_USAGE_STATE, parseUsageState, type UsageState, type UsageWork } from "@/lib/billing/usage";
import { createClient } from "@/lib/supabase/client";

import { PlanSheet } from "./PlanSheet";
import { iconSm } from "@/components/shadcn/classes";

/**
 * What a founder sees when included work has stopped (wave 4 C2): at 100% of a paid plan's allowance, a banner on Sales,
 * Post and Feed; after a free account's free scan, one locked card on Post and Feed. Both read `my_usage_state()` (A1).
 * SQL refuses the stopped work on its own; these only say so before the founder presses a button.
 */

/** Read once per screen. Until it answers (or if it fails) nothing is shown: no lock over work that still runs. */
export function useUsageState(): UsageState | null {
  const [state, setState] = useState<UsageState | null>(null);
  useEffect(() => {
    let alive = true;
    void createClient()
      .rpc("my_usage_state")
      .then(({ data, error }) => {
        if (alive) setState(error ? { ...OPEN_USAGE_STATE } : parseUsageState(data));
      });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

const STOPPED_WORDS: Record<UsageWork, string> = {
  read: "reading what Ferreto found",
  edit: "editing",
  copy_drafts: "copying your drafts",
  post_drafts: "new post drafts",
  reddit_scan: "reading new communities",
  research: "competitor research",
};

/** "a, b and c". */
export function listOf(words: string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "");
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const resetDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : null);

/** What stopped, from SQL's list, as one phrase: "New scans and competitor research". */
export function stoppedLine(state: UsageState): string {
  return capital(listOf(state.stopped.map((w) => STOPPED_WORDS[w])));
}

/**
 * 100% of the month's allowance used (paid plans): what stopped and until when, what still works, and the way to the
 * plans. Shown on Sales, Post and Feed.
 */
export function AllowanceBanner({ state, testId = "usage-allowance-used" }: { state: UsageState | null; testId?: string }) {
  if (!state || state.reason !== "allowance_used") return null;
  const stopped = stoppedLine(state);
  const day = resetDay(state.resetsAt);
  return (
    <div className="my-3.5 flex flex-wrap items-center gap-3 rounded-[10px] border bg-card p-3.5 [&_b]:font-semibold [&_.meta]:mt-0.5 [&_.meta]:leading-normal max-sm:[&>:is(a,button)]:min-h-11 max-sm:[&>:is(a,button)]:flex-auto max-sm:[&>:is(a,button)]:basis-full max-sm:[&>:is(a,button)]:justify-center data-[testid=usage-allowance-used]:border-warning data-[testid=usage-allowance-used]:bg-warning-wash data-[testid=sales-paused]:border-warning data-[testid=sales-paused]:bg-warning-wash data-[testid=usage-allowance-used]:[&_.meta]:text-muted-foreground data-[testid=sales-paused]:[&_.meta]:text-muted-foreground" role="status" data-testid={testId}>
      <div style={{ flex: "1 1 260px", minWidth: "0" }}>
        <b>You used 100% of this month&apos;s allowance</b>
        <div className="text-[12.5px] text-subtle">
          {stopped ? `${stopped} stop until ${day ?? "the allowance resets"}.` : `New work waits until ${day ?? "the allowance resets"}.`} The people
          already found, your drafts and your posts keep working.
        </div>
      </div>
      <a href="/app/billing#billing-plans" className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-input bg-transparent px-3 text-sm text-foreground no-underline hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50" style={{ textDecoration: "none" }}>
        See plans
      </a>
    </div>
  );
}

/**
 * A free account after its free scan, on Post and Feed: one locked card with the reason and the plan. `where` picks
 * the first sentence; the rest comes from what SQL says stopped.
 */
export function FreeLockedCard({ state, where }: { state: UsageState | null; where: "post" | "feed" }) {
  const [plans, setPlans] = useState(false);
  if (!state || state.reason !== "free_scan_used") return null;
  const stopped = stoppedLine(state);
  const title =
    where === "post"
      ? state.stopped.includes("post_drafts")
        ? "Your free post draft is used"
        : "Your free scan is used"
      : "Your free scan is done";
  const lead =
    where === "post"
      ? "Post writes from what people said in your scans, so the next drafts come with a plan."
      : "You have seen who is asking. Writing to them, and finding more people, comes with a plan.";
  return (
    <section className="my-3.5 flex flex-wrap items-center gap-3 rounded-[10px] border bg-card p-3.5 [&_b]:font-semibold [&_.meta]:mt-0.5 [&_.meta]:leading-normal max-sm:[&>:is(a,button)]:min-h-11 max-sm:[&>:is(a,button)]:flex-auto max-sm:[&>:is(a,button)]:basis-full max-sm:[&>:is(a,button)]:justify-center data-[testid=usage-allowance-used]:border-warning data-[testid=usage-allowance-used]:bg-warning-wash data-[testid=sales-paused]:border-warning data-[testid=sales-paused]:bg-warning-wash data-[testid=usage-allowance-used]:[&_.meta]:text-muted-foreground data-[testid=sales-paused]:[&_.meta]:text-muted-foreground border-dashed" data-testid={`free-locked-${where}`} aria-labelledby={`free-locked-${where}-title`}>
      <span className="inline-flex size-8 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden="true">
        <svg className={iconSm} viewBox="0 0 24 24">
          <rect width="18" height="11" x="3" y="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      </span>
      <div style={{ flex: "1 1 240px", minWidth: "0" }}>
        <b id={`free-locked-${where}-title`}>{title}</b>
        <div className="text-[12.5px] text-subtle">
          {lead}
          {stopped ? ` Locked: ${stopped.charAt(0).toLowerCase()}${stopped.slice(1)}.` : ""} The people already found and the
          drafts you have stay yours.
        </div>
      </div>
      <button type="button" className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border-0 bg-primary px-3.5 text-sm font-semibold text-primary-foreground no-underline hover:bg-[var(--accent-hover)] hover:text-primary-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-primary" onClick={() => setPlans(true)}>
        See plans
      </button>
      <PlanSheet open={plans} onClose={() => setPlans(false)} action={where === "post" ? "write more posts" : "reply to these people"} />
    </section>
  );
}
