"use client";

/**
 * The feed (Main.dc.html): the greeting, the week's workflow, the list that needs the founder (one row per thing,
 * opened in place) and the agents. The Context column on the left and the chat on the right are the shell's, so they
 * stay put when the founder switches to Calendar, Sales or Analytics.
 *
 * Data: `DashboardScreen` (`/api/v1/screens/dashboard`) for the queue, Today, the goal and the team; Schedule's week for
 * what is planned, scheduled and posted. Rows open the real approval card, so every decision keeps its own actions.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Children, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { AllowanceBanner, FreeLockedCard, useUsageState } from "@/components/billing/UsageNotice";
import { ConnectSheet } from "@/components/billing/ConnectSheet";
import { PlanSheet } from "@/components/billing/PlanSheet";
import { ApprovalCard, type DecideHandler } from "@/components/cards/ApprovalCard";
import { RatingSheet } from "@/components/cards/RatingSheet";
import { fillChat } from "@/components/dashboard/TodayBlock";
import { useDashboard } from "@/components/dashboard/useDashboard";
import { useLive } from "@/components/clipping/useLive";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { REACH_LEVEL_LABEL } from "@/lib/cmo/reach";
import { isTodayPrompt } from "@/lib/cmo/today";
import type { ApprovalCard as Card } from "@/lib/screens/approval-card";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import type { WriterScreen } from "@/lib/screens/writer";
import type { AgentCard, TodayRowData } from "@/lib/screens/dashboard";

import { KIND_ICON, PLATFORM_ICON, cardIcon, kindLabel, whenLabel } from "./cards";
import { PlatformBadge } from "./platform-logos";
import { agentTabHref } from "@/lib/cmo/agent-tabs";
import type { AgentChannel } from "@/lib/cmo/agent-flags";

import { CalendarView } from "./CalendarView";
import { useHeldFirst } from "./live";
import { Count, Pill, useListMotion } from "./motion";
import { PageHeader } from "./PageHeader";
import { dayLabel, draftsLeftOver, draftsThisWeek } from "./week";

import { Icon } from "@/components/icons";
import { buttonVariants } from "@/components/shadcn/button";
import { chip, icon, iconSm, segment, surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";
import { ALWAYS_OWN } from "@/lib/cmo/posting-plan";
import { MID_COLUMN } from "./frame";

type Draft = WriterScreen["drafts"][number];

/**
 * What an agent is set to, in that channel's own unit: posts a day for the four fast channels, posts a week PER
 * COMMUNITY for Reddit, because that is the unit a community's rules use. "Writes its own" is said where it is on,
 * since that is the one setting that changes what the founder reads the next morning.
 */
function cadenceLine(a: AgentCard): string {
  const own = a.ownPosts || ALWAYS_OWN.includes(a.channel) ? " · writes its own" : "";
  if (a.channel === "reddit") {
    const n = a.perWeekPerSub ?? 0;
    return `${n === 0 ? "No posts" : `${n} a week`} in each community${own}`;
  }
  const n = a.perDay ?? 0;
  return `${n === 0 ? "No posts planned" : n === 1 ? "1 post a day" : `${n} posts a day`}${own}`;
}

type Step = "planned" | "waiting" | "making" | "scheduled" | "posted";

const dayLine = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const timeLine = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/** Where a piece of the week stands, in the founder's words. The feed keeps a row for it at every step. */
const ROW = "flex min-h-[52px] w-full items-center gap-3 border-0 bg-transparent py-2 pr-2.5 pl-3 text-left";
const EMPTY_BOX = "overflow-hidden rounded-[10px] border bg-card";
const ROW_DO = "inline-flex h-7 shrink-0 cursor-pointer items-center rounded-sm border border-input bg-card px-3 text-[13.5px] font-medium whitespace-nowrap text-foreground no-underline hover:bg-accent focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:min-h-11 max-sm:px-3.5 max-sm:last:ml-auto";
const ROW_SKIP = "h-7 cursor-pointer rounded-sm border-0 bg-transparent px-2.5 text-[13.5px] text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50 shrink-0 whitespace-nowrap max-sm:min-h-11 max-sm:px-3.5";
const SKIP = "h-7 cursor-pointer rounded-sm border-0 bg-transparent px-2.5 text-[13.5px] text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50";
const SEC = "mb-2 flex items-center justify-between [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold [&>h2]:tracking-[-0.1px] max-sm:[&>:is(a,button)]:inline-flex max-sm:[&>:is(a,button)]:min-h-11 max-sm:[&>:is(a,button)]:items-center";
const STAGE_BASE = "inline-flex h-[22px] shrink-0 items-center rounded-sm px-2 text-[12.5px] font-medium whitespace-nowrap";
const STAGE_TONE: Record<"plan" | "new" | "wait" | "ok", string> = {
  plan: cn(STAGE_BASE, "border bg-muted text-muted-foreground"),
  new: cn(STAGE_BASE, "bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-primary"),
  wait: cn(STAGE_BASE, "bg-[color-mix(in_srgb,var(--warn)_16%,transparent)] text-warning"),
  ok: cn(STAGE_BASE, "bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-success"),
};

const STAGE: Record<Draft["column"], { label: string; tone: "plan" | "new" | "wait" | "ok" }> = {
  planned: { label: "Planned", tone: "plan" },
  drafting: { label: "Being written", tone: "new" },
  waiting: { label: "Waiting on you", tone: "wait" },
  scheduled: { label: "Approved", tone: "ok" },
  posted: { label: "Posted", tone: "ok" },
};

const draftKind = (d: Draft) =>
  d.kind === "caption" ? `${PLATFORM_LABEL[d.platform] ?? d.platform} video` : `${PLATFORM_LABEL[d.platform] ?? d.platform} post`;
const draftIcon = (d: Draft) =>
  d.kind === "caption" ? KIND_ICON.price : (PLATFORM_ICON[d.platform] ?? KIND_ICON.post);

/**
 * A row whose tile is the platform's logo does not write the platform again (owner, 2026-11-28: logos, not words): a
 * post shows only its title, a time shows "Time", a reply only its community, and not even that when the title has it.
 * undefined: the tile is not a logo, the whole kind shows.
 */
function cardShortKind(card: Card): string | null | undefined {
  if (card.kind === "post" && card.account && (card.body.kind !== "post" || (card.body.targets?.length ?? 1) <= 1)) return null;
  if (card.kind === "schedule" && card.account) return "Time";
  if (card.body.kind === "reply") {
    const community = card.body.community;
    return community && !card.title.includes(community) ? community : null;
  }
  return undefined;
}

/** "Thu 12 Nov, 09:00" for a draft with a time, its day otherwise. */
function draftWhen(d: Draft): string | null {
  if (d.at) return timeLine.format(new Date(d.at));
  return dayLabel(d);
}

/** Each department's line in Activity starts with its icon, not its name (owner, 2026-11-29); the name is the tooltip. */
const WHO_ICON: Record<string, string> = {
  you: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  brain: "m12 3-1.9 5.8L4 12l6.1 3.2L12 21l1.9-5.8L20 12l-6.1-3.2Z",
  writer: "M12 20h9M16.4 3.6a2 2 0 0 1 2.9 2.9L7 18.8l-4 1 1-4Z",
  studio: "m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 10.5M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
  schedule: "m22 2-7 20-4-9-9-4ZM22 2 11 13",
  publish: "m22 2-7 20-4-9-9-4ZM22 2 11 13",
  sales: "M7.9 20A9 9 0 1 0 4 16.1L2 22Z",
  research: "m21 21-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z",
};

const WHO: Record<string, string> = { you: "You", brain: "Ferreto", writer: "Writer", studio: "Video", schedule: "Post", publish: "Post", sales: "Sales", research: "Research" };

/** "just now", "12 min ago", "3 h ago", then the day. */
function ago(at: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return dayLine.format(new Date(at));
}

/** "marcus.le@…" → "Marcus": the greeting uses the founder's first name when the email gives one. */
function firstName(email: string | null | undefined): string | null {
  const local = (email ?? "").split("@")[0]?.split(/[._+\-\d]/)[0] ?? "";
  return local.length >= 2 ? local.charAt(0).toUpperCase() + local.slice(1).toLowerCase() : null;
}

const Chevron = ({ up, color }: { up?: boolean; color?: string }) => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true" style={color ? { color } : undefined}>
    <path d={up ? "m18 15-6-6-6 6" : "m6 9 6 6 6-6"} />
  </svg>
);

/**
 * One row of the list: tile, kind and title, a short meta, then its actions or a chevron. The open row is the same card
 * with an accent border (`data-active`), never an inverted one (redesign 2026-11-28).
 */
function Row({
  icon,
  kind,
  title,
  meta,
  open,
  onToggle,
  actions,
  children,
  cardId,
  motionId,
  shortKind,
  testId = "feed-row",
}: {
  /** Which piece of work this is, so the row glides when the list around it changes. */
  motionId?: string;
  testId?: string;
  icon: ReactNode;
  kind: string;
  /** What the row shows of `kind` when its tile already names the platform; null shows nothing. `kind` stays for screen readers. */
  shortKind?: string | null;
  title: string;
  meta?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  actions?: ReactNode;
  children?: ReactNode;
  /** The approval card behind the row, for tests and the row's own lookups. */
  cardId?: string;
}) {
  const inRow = !(onToggle && !actions);
  const line = (
    <>
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-[7px] border bg-muted text-foreground">{icon}</span>
      <span className={cn("min-w-0 flex-auto truncate text-sm font-medium max-sm:line-clamp-2 max-sm:whitespace-normal", inRow && "max-sm:basis-[calc(100%-48px)]")}>
        {shortKind === undefined ? (
          <span className="font-normal text-muted-foreground">{kind} · </span>
        ) : (
          <>
            <span className="sr-only">{kind} · </span>
            {shortKind ? (
              <span className="font-normal text-muted-foreground" aria-hidden="true">
                {shortKind} ·{" "}
              </span>
            ) : null}
          </>
        )}
        {title}
      </span>
      {meta ? (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-[12.5px] text-subtle tabular-nums",
            inRow && "max-sm:ml-[38px] max-sm:min-w-0 max-sm:flex-[1_1_0] max-sm:overflow-hidden max-sm:text-ellipsis max-sm:whitespace-nowrap",
            testId === "week-row" ? "shrink-0 whitespace-nowrap max-sm:hidden" : "sm:min-w-0 sm:shrink-[99999]",
          )}
        >
          {/* The title says what happened, so a long note gives way first. */}
          {typeof meta === "string" ? <span className="min-w-0 max-sm:truncate sm:line-clamp-2">{meta}</span> : meta}
        </span>
      ) : null}
    </>
  );
  return (
    <div className={cn(surface, "overflow-hidden rounded-lg p-0 text-foreground")} data-active={open && children ? "" : undefined} data-motion={motionId ?? cardId} data-testid={testId} data-card-id={cardId}>
      {onToggle && !actions ? (
        <button type="button" className={cn(ROW, "cursor-pointer focus-visible:rounded-lg focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-none")} onClick={onToggle} aria-expanded={open}>
          {line}
          <Chevron up={open} color="var(--subtle)" />
        </button>
      ) : (
        <div className={cn(ROW, "max-sm:flex-wrap max-sm:gap-y-1 max-sm:px-2.5 max-sm:py-2")}>
          {line}
          {actions}
        </div>
      )}
      {open && children ? <div className="animate-rise border-t bg-transparent p-4 pl-[52px] max-sm:pl-4">{children}</div> : null}
    </div>
  );
}

function CardRow({ card, open, onToggle, onLater, onDecide, sample }: { card: Card; open: boolean; onToggle: () => void; onLater: () => void; onDecide: DecideHandler; sample: boolean }) {
  const label = kindLabel(card);
  const when = whenLabel(card);
  // A Sales card says how far the person can be reached, as Sales does (wave 4 B3/C2): "DM ready", and why when open.
  const reach = card.body.kind === "reply" ? (card.body.reach ?? null) : null;
  const meta = reach ? (
    <>
      <span className={cn(chip, "mr-1 flex-none whitespace-nowrap")} data-tone={reach.level === "reply_first" ? undefined : "ok"} data-testid="feed-reach-level">
        {REACH_LEVEL_LABEL[reach.level]}
      </span>
      {when ? ` ${when}` : null}
    </>
  ) : (
    when
  );
  return (
    <Row
      cardId={card.id}
      icon={cardIcon(card)}
      kind={label}
      shortKind={cardShortKind(card)}
      title={card.title}
      meta={meta}
      open={open}
      onToggle={onToggle}
      actions={
        open ? undefined : (
          <>
            <button type="button" className={ROW_SKIP} onClick={onLater}>
              Not now
            </button>
            <button type="button" className={ROW_DO} onClick={onToggle}>
              Review
            </button>
          </>
        )
      }
    >
      {reach ? (
        <p className="mb-3 text-xs leading-normal text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground" data-testid="feed-reach-reason">
          <b>{REACH_LEVEL_LABEL[reach.level]}</b> · {reach.reason}
        </p>
      ) : null}
      {/* The real card body: its versions, text, time and every action it has (cards.css draws it as the artboard does). */}
      <ApprovalCard card={card} sample={sample} onDecide={onDecide} open headingLevel="h3" />
    </Row>
  );
}

function TodayAction({ row, onAsk }: { row: TodayRowData; onAsk: () => void }) {
  if (row.action.type === "chat") {
    const prompt = row.action.prompt;
    return (
      <button
        type="button"
        className={ROW_DO}
        onClick={() => {
          onAsk();
          fillChat(prompt);
        }}
      >
        {row.action.label}
      </button>
    );
  }
  if (row.action.type === "link") {
    return (
      <Link className={ROW_DO} href={row.action.href} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
        {row.action.label}
      </Link>
    );
  }
  return null;
}

const ICON_SPARK = (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
  </svg>
);

/** Rows a section shows before "Show more": the feed stays one screen tall. */
const BOX_ROWS = 5;

/**
 * One section's rows in their own frame, five at a time (owner, 2026-11-12: the feed ran far down the page). `keep`
 * opens it whole, so a card opened from a row below the fifth is never hidden.
 */
function Box({ children, testId, keep = false, scope = "" }: { children: ReactNode; testId: string; keep?: boolean; scope?: string }) {
  const [all, setAll] = useState(false);
  const rows = Children.toArray(children);
  const open = all || keep;
  const more = rows.length - BOX_ROWS;
  const listRef = useListMotion<HTMLDivElement>({ scope: `${scope}/${open}`, glow: true });
  return (
    <div ref={listRef} className="relative mb-[26px] flex flex-col gap-1.5 rounded-lg border bg-card p-2" data-testid={testId}>
      {open ? rows : rows.slice(0, BOX_ROWS)}
      {more > 0 && !keep ? (
        <button type="button" className="mt-0.5 cursor-pointer self-center rounded-sm border-0 bg-transparent px-3 py-1 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground max-sm:min-h-11 max-sm:min-w-11" aria-expanded={all} onClick={() => setAll(!all)} data-testid={`${testId}-more`}>
          {all ? "Show less" : `Show ${more} more`}
        </button>
      ) : null}
    </div>
  );
}

export function Feed({ email }: { email?: string | null }) {
  const { state, decideCard, reload, planSheet, closePlanSheet } = useDashboard();
  const [week, reloadWeek] = useScreen("schedule");
  const [writer, reloadWriter] = useScreen("writer");
  const usageState = useUsageState();
  const { focusChat, openLogs, workVersion } = useShellState();
  const { userId } = useShellAccount();
  const search = useSearchParams();
  const [step, setStep] = useState<Step>("waiting");
  // The whole week, every channel at once: the one view a single channel's page cannot give (owner, 2026-12-19).
  const [weekView, setWeekView] = useState<"list" | "week">("list");
  const [open, setOpen] = useState<string | null>(null);
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());

  // `?ask=1` and Today's `prompt` land in the chat's box; the founder sends it. Only a request Today writes is taken.
  const asking = search.get("ask") === "1";
  const asked = search.get("prompt") ?? "";
  const prompt = isTodayPrompt(asked) ? asked : "";
  useEffect(() => {
    if (!asking) return;
    focusChat();
    if (prompt) fillChat(prompt);
    const url = new URL(window.location.href);
    url.searchParams.delete("ask");
    url.searchParams.delete("prompt");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [asking, prompt, focusChat]);
  // `?rate=1`: "Rate your first drafts" (cmo-review-3 2.2) opens over the feed while the flag is there.
  const rating = search.get("rate") === "1";
  const closeRating = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("rate");
    window.history.replaceState(null, "", url.pathname + url.search);
    void reload();
  }, [reload]);
  // `?connect=1`: back from buying a plan, connect the accounts you post from (owner 2026-11-24). Once: closing drops it.
  const connecting = search.get("connect") === "1";
  const closeConnect = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("connect");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);
  useEffect(() => {
    if (workVersion > 0) void reload();
  }, [workVersion, reload]);

  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" ? state.live : null;
  const slots = week.status === "ready" ? week.data.slots : [];
  const drafts = useMemo(() => (writer.status === "ready" ? draftsThisWeek(writer.data.drafts) : []), [writer]);
  // Last week's drafts nobody decided: not this week's, but still the founder's to approve or skip.
  const leftOver = useMemo(() => (writer.status === "ready" ? draftsLeftOver(writer.data.drafts) : []), [writer]);

  // The week's rows and the calendar's slots are their own reads. Whatever moves the queue (a decision here, a new
  // card, a line in the log, Refresh) also moves them, so they are read again right after it: an approved post turns
  // "Approved" in place instead of vanishing until the next visit. One read for a burst of events.
  const side = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadSide = useCallback(() => {
    if (side.current) clearTimeout(side.current);
    side.current = setTimeout(() => {
      reloadWeek();
      reloadWriter();
    }, 400);
  }, [reloadWeek, reloadWriter]);
  useEffect(() => () => void (side.current && clearTimeout(side.current)), []);
  const queueRef = data?.queue;
  const logRef = data?.log;
  const seen = useRef(false);
  useEffect(() => {
    if (!queueRef) return;
    // The first answer arrives with the side reads already under way.
    if (!seen.current) {
      seen.current = true;
      return;
    }
    reloadSide();
  }, [queueRef, logRef, reloadSide]);
  // A slot that changes on its own (published, missed, moved from the Calendar in another tab).
  useLive("schedule_slots", userId ? `user_id=eq.${userId}` : null, reloadSide, Boolean(userId) && Boolean(live?.queue), false, "feed");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);

  const counts = useMemo(() => {
    const waiting = data?.queue.filter((c) => c.status === "waiting").length ?? 0;
    // People to answer in the Email agent wait on the founder as much as a card does.
    const toAnswer = data?.today.email?.toAnswer ?? 0;
    return {
      // A week without a plan still has its calendar: count what Writer lists for this week too.
      planned: Math.max(data?.week.deliverables.total ?? 0, data?.week.itemsThisWeek ?? 0),
      waiting: waiting + toAnswer,
      making: data?.team.nodes.filter((n) => n.state === "working").length ?? 0,
      scheduled: slots.filter((s) => s.status === "scheduled").length,
      posted: slots.filter((s) => s.status === "posted").length,
    };
  }, [data, slots]);

  // One icon per step, with its word always next to it (redesign 2026-11-28: a chip never cuts its status).
  const steps: { id: Step; label: string; d: string }[] = [
    { id: "planned", label: "planned", d: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" },
    { id: "waiting", label: "waiting on you", d: "M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" },
    { id: "making", label: "being made", d: "m12 3-1.9 5.8L4 12l6.1 3.2L12 21l1.9-5.8L20 12l-6.1-3.2Z" },
    { id: "scheduled", label: "scheduled", d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2" },
    { id: "posted", label: "posted", d: "m22 2-7 20-4-9-9-4ZM22 2 11 13" },
  ];

  const cards = (data?.queue ?? []).filter((c) => c.status === "waiting" && !later.has(c.id));
  const todayRows = data?.today.rows ?? [];
  const inToday = new Set(todayRows.flatMap((r) => (r.action.type === "card" ? [r.action.approvalId] : [])));
  // Today's rows first (in their order), then every other card that waits: one list, as on the artboard.
  type Item = { type: "card"; card: Card } | { type: "row"; row: TodayRowData };
  const ordered: Item[] = [];
  for (const row of todayRows) {
    if (row.action.type !== "card") {
      ordered.push({ type: "row", row });
      continue;
    }
    const id = row.action.approvalId;
    const card = cards.find((c) => c.id === id);
    if (card) ordered.push({ type: "card", card });
  }
  for (const card of cards) if (!inToday.has(card.id)) ordered.push({ type: "card", card });
  const firstCardId = useHeldFirst(ordered.flatMap((item) => (item.type === "card" ? [item.card.id] : [])));
  const openId = open ?? firstCardId;
  // A card opened below the fifth row (from This week's Review) opens the Today frame whole, so it is on screen.
  const openBeyond = openId !== null && ordered.findIndex((item) => item.type === "card" && item.card.id === openId) >= BOX_ROWS;

  /** Opens a waiting card where it sits in the list above and brings it into view. */
  const review = (approvalId: string) => {
    setStep("waiting");
    setLater((was) => new Set([...was].filter((id) => id !== approvalId)));
    setOpen(approvalId);
    requestAnimationFrame(() => document.querySelector(`[data-testid="feed-row"][data-card-id="${CSS.escape(approvalId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const queued = new Set((data?.queue ?? []).filter((c) => c.status === "waiting").map((c) => c.id));

  const weekRow = (d: Draft) => {
    const stage = STAGE[d.column];
    const when = draftWhen(d);
    return (
      <Row
        key={d.id}
        motionId={d.id}
        testId="week-row"
        icon={draftIcon(d)}
        kind={draftKind(d)}
        shortKind={d.kind === "caption" || !PLATFORM_ICON[d.platform] ? undefined : null}
        title={d.title}
        meta={d.column === "scheduled" && when ? `Goes out ${when}` : d.column === "posted" && when ? when : (when ?? undefined)}
        actions={
          <>
            <span className={STAGE_TONE[stage.tone]} data-stage={d.column}>
              {stage.label}
            </span>
            {d.column === "waiting" ? (
              d.approvalId && queued.has(d.approvalId) ? (
                <button type="button" className={ROW_DO} onClick={() => review(d.approvalId!)}>
                  Review
                </button>
              ) : (
                <Link className={ROW_DO} href={agentTabHref(d.platform as AgentChannel, "drafts")}>
                  Open in {PLATFORM_LABEL[d.platform] ?? "its channel"}
                </Link>
              )
            ) : null}
          </>
        }
      />
    );
  };
  const emptyRow = (text: ReactNode) => (
    <div className={EMPTY_BOX}>
      <div className={cn(ROW, "justify-center text-muted-foreground")}>
        {text}
      </div>
    </div>
  );

  const done = data?.today.done ?? 0;
  const total = Math.max(data?.today.total ?? 0, done);
  const progress = total > 0 ? `${Math.round((done / total) * 100)}%` : "0%";
  const name = firstName(email);
  const needs = counts.waiting;
  const held = data?.week.heldCards ?? 0;

  const slotRows = (wanted: "scheduled" | "posted") =>
    slots
      .filter((s) => s.status === wanted)
      .map((s) => (
        <Row
          key={s.id}
          motionId={s.id}
          icon={PLATFORM_ICON[s.where.platform] ?? KIND_ICON.post}
          kind={`${s.where.platform === "x" ? "X" : s.where.platform.charAt(0).toUpperCase() + s.where.platform.slice(1)} post`}
          shortKind={PLATFORM_ICON[s.where.platform] ? null : undefined}
          title={s.title}
          meta={s.note ?? timeLine.format(new Date(s.at))}
          actions={
            <>
              <span className={STAGE_TONE.ok}>{wanted === "posted" ? "Posted" : "Approved"}</span>
            </>
          }
        />
      ));
  const scheduledRows = slotRows("scheduled");
  const postedRows = slotRows("posted");
  const working = data?.team.nodes.filter((n) => n.state === "working") ?? [];
  const agents = data?.agents ?? [];
  const emailWork = data?.today.email;
  const agentsWaiting = agents.reduce((n, a) => n + a.waiting, 0);
  const agentsActive = agents.filter((a) => a.state === "active").length;

  return (
    <>
      <PlanSheet open={planSheet} onClose={closePlanSheet} />
      <ConnectSheet open={connecting} onClose={closeConnect} />
      <RatingSheet open={rating} onClose={closeRating} />

      <main className={MID_COLUMN} data-testid="v2-dashboard">
        <div className="relative mx-auto min-h-0 w-full max-w-[920px] flex-auto overflow-auto px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8 has-[>.ag-work]:max-w-[1240px] has-[>.ag-work]:[container-type:inline-size]">
          <PageHeader
            title={<span data-testid="dash-headline">{name ? `Hi, ${name}.` : "Hi."}</span>}
            status={
              state.status === "loading"
                ? "Loading your team…"
                : needs === 0
                  ? held > 0
                    ? `Nothing in the queue today. ${held} ${held === 1 ? "card is" : "cards are"} held until tomorrow.`
                    : "Nothing waits on you."
                  : `${needs} ${needs === 1 ? "item needs" : "items need"} your attention today.`
            }
            actions={
              <>
                <button type="button" className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Refresh" title="Refresh" onClick={() => void reload()}>
                  <svg className={icon} viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                    <path d="M21 3v5h-5" />
                    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                    <path d="M8 16H3v5" />
                  </svg>
                </button>
              </>
            }
          />

          {state.status === "error" ? (
            <div className={EMPTY_BOX} role="alert">
              <div className={cn(ROW, "text-muted-foreground")}>
                {state.message}
                <div style={{ flex: "1 1 auto" }}></div>
                <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => void reload()}>
                  Try again
                </button>
              </div>
            </div>
          ) : null}

          {/* The five channel agents (owner, 2026-12-17): what each is set to and what waits. Read only — every
              switch is on the agent's own page, so a card is a link, never a control. They lead the feed (owner,
              2026-12-19: "ở trang feed, mấy agent phải nằm đầu tiên rồi mới tới mấy draft dưới") and stay put
              whatever the flow filter is set to. */}
          {agents.length ? (
            <>
              <div className={SEC}>
                <h2>Agents</h2>
                <span className="text-[12.5px] text-subtle" data-testid="feed-agents-count">
                  {agentsWaiting} {agentsWaiting === 1 ? "draft waits" : "drafts wait"} · {agentsActive} of {agents.length} active
                </span>
              </div>
              {/* One frame, never cards that wrap 4 + 1: a line each on a phone, five even columns where they fit. */}
              <div className="@container/agents mb-6">
                <div className="grid overflow-hidden rounded-lg border bg-card @min-[700px]/agents:grid-cols-6" data-testid="feed-agents">
                  {agents.map((a) => (
                    <Link
                      key={a.channel}
                      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b px-3.5 py-3 text-foreground no-underline outline-none transition-colors last:border-b-0 hover:bg-accent focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] @min-[700px]/agents:grid-cols-[auto_minmax(0,1fr)] @min-[700px]/agents:content-start @min-[700px]/agents:gap-y-3 @min-[700px]/agents:border-r @min-[700px]/agents:border-b-0 @min-[700px]/agents:py-4 @min-[700px]/agents:last:border-r-0"
                      href={`/app/agents/${a.channel}`}
                      data-state={a.state}
                      data-testid={`feed-agent-${a.channel}`}
                    >
                      <PlatformBadge platform={a.channel} size={32} label={PLATFORM_LABEL[a.channel]} dim={a.state !== "active"} />
                      <span className="flex min-w-0 flex-col @min-[700px]/agents:order-3 @min-[700px]/agents:col-span-2">
                        <span className="truncate text-sm font-medium">{a.account ?? PLATFORM_LABEL[a.channel]}</span>
                        <span className={cn("text-xs text-muted-foreground @max-[700px]/agents:truncate", a.state !== "active" && "text-warning")}>
                          {a.state === "off" ? (a.channel === "facebook" ? "Needs a Page" : "Not connected") : a.state === "paused" ? "Paused" : cadenceLine(a)}
                        </span>
                      </span>
                      <span className="text-right text-xs whitespace-nowrap text-muted-foreground @min-[700px]/agents:order-2">
                        {a.waiting ? (
                          <>
                            <Count value={a.waiting} className="text-lg leading-none font-semibold text-primary-text" /> {a.waiting === 1 ? "draft" : "drafts"}
                          </>
                        ) : (
                          "No drafts"
                        )}
                      </span>
                    </Link>
                  ))}
                  {/* The Email agent (cold outreach, 2026-12-22): not a social channel, so not in `agents`; its own page. */}
                  <Link
                    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3.5 py-3 text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] @min-[700px]/agents:grid-cols-[auto_minmax(0,1fr)] @min-[700px]/agents:content-start @min-[700px]/agents:gap-y-3 @min-[700px]/agents:py-4"
                    href="/app/agents/email"
                    data-testid="feed-agent-email"
                  >
                    <span className="flex size-8 items-center justify-center rounded-md bg-muted" aria-hidden="true">
                      <Icon name="mail" size={16} />
                    </span>
                    <span className="flex min-w-0 flex-col @min-[700px]/agents:order-3 @min-[700px]/agents:col-span-2">
                      <span className="truncate text-sm font-medium">Email</span>
                      <span className="text-xs text-muted-foreground @max-[700px]/agents:truncate">Finds people to email every morning</span>
                    </span>
                    {emailWork && (emailWork.toAnswer > 0 || emailWork.ready > 0) ? (
                      <span className="text-right text-xs whitespace-nowrap text-muted-foreground @min-[700px]/agents:order-2" data-testid="feed-email-count">
                        <Count value={emailWork.toAnswer || emailWork.ready} className="text-lg leading-none font-semibold text-primary-text" /> {emailWork.toAnswer > 0 ? "to answer" : "ready"}
                      </span>
                    ) : null}
                  </Link>
                </div>
              </div>
            </>
          ) : null}

          <AllowanceBanner state={usageState} />
          <FreeLockedCard state={usageState} where="feed" />
          <div className="mb-6 flex flex-wrap gap-2 max-sm:-mx-4 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:py-0.5 max-sm:[scrollbar-width:none]" role="group" aria-label="This week's workflow">
            {steps.map((s) => (
              <button key={s.id} type="button" className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border bg-card py-1 pr-3 pl-2.5 text-sm leading-[1.3] transition-colors flex-none whitespace-nowrap text-muted-foreground [font-family:inherit] outline-none hover:border-input hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-primary-wash aria-pressed:text-primary-text pointer-coarse:min-h-11 max-sm:pr-2.5 max-sm:pl-2 [&_svg]:size-[15px] [&_svg]:flex-none [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:[stroke-width:1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round] [&_b]:font-semibold [&_b]:text-foreground aria-pressed:[&_b]:text-inherit" aria-pressed={step === s.id} onClick={() => setStep(s.id)} data-testid={`flow-${s.id}`}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={s.d} />
                </svg>
                <b>
                  <Count value={counts[s.id]} />
                </b>
                <span className="fd-step-label">{s.label}</span>
              </button>
            ))}
          </div>

          <div className={SEC}>
            <h2>{step === "waiting" ? "Today" : steps.find((s) => s.id === step)!.label.replace(/^./, (c) => c.toUpperCase())}</h2>
            {step === "waiting" ? (
              <span className="text-[12.5px] text-subtle" data-testid="today-count">
                <span className="mr-2 inline-block h-1 w-14 overflow-hidden rounded-[4px] bg-input align-middle [&>i]:block [&>i]:h-full [&>i]:bg-success [&>i]:transition-[width] [&>i]:duration-500" aria-hidden="true">
                  <i style={{ width: progress }}></i>
                </span>
                {done} of {total} done
              </span>
            ) : null}
          </div>

          <Box testId="approval-queue" keep={openBeyond} scope={step}>
            {step === "waiting" && data && live ? (
              ordered.length === 0 ? (
                <div className={EMPTY_BOX}>
                  <div className={cn(ROW, "justify-center text-muted-foreground")}>
                    {ICON_SPARK}
                    {held > 0 ? (
                      <span>
                        {held} {held === 1 ? "card is" : "cards are"} held until tomorrow (about ten new cards a day).
                        {" "}They are in this week's list below.
                      </span>
                    ) : (
                      <>Nothing waits on you. Tomorrow&apos;s post is written overnight.</>
                    )}
                  </div>
                </div>
              ) : (
                ordered.map((item) =>
                  item.type === "card" ? (
                    <CardRow
                      key={item.card.id}
                      card={item.card}
                      open={openId === item.card.id}
                      onToggle={() => setOpen(openId === item.card.id ? "" : item.card.id)}
                      onLater={() => setLater((was) => new Set([...was, item.card.id]))}
                      onDecide={decideCard}
                      sample={!live.queue}
                    />
                  ) : (
                    <Row key={item.row.id} motionId={item.row.id} icon={item.row.reason === "email" ? <Icon name="mail" size={15} /> : ICON_SPARK} kind={item.row.reason === "email" ? "Email" : item.row.department === "brain" ? "Ferreto" : item.row.department.charAt(0).toUpperCase() + item.row.department.slice(1)} title={item.row.title} meta={item.row.reason === "email" && item.row.detail ? <span className="block max-w-[320px] min-w-0 truncate max-sm:max-w-full" title={item.row.detail}>{item.row.detail}</span> : (item.row.detail ?? undefined)} actions={<TodayAction row={item.row} onAsk={focusChat} />} />
                  ),
                )
              )
            ) : null}
            {step === "scheduled" ? (scheduledRows.length ? scheduledRows : emptyRow("Nothing is scheduled yet. Approve a post and it shows here with its time.")) : null}
            {step === "posted" ? (postedRows.length ? postedRows : emptyRow("Nothing went out this week yet.")) : null}
            {step === "planned" ? (drafts.length ? drafts.map(weekRow) : emptyRow(writer.status === "loading" ? "Loading this week…" : "Nothing is planned for this week yet. Ask Ferreto to plan the week.")) : null}
            {step === "making" && data
              ? working.length
                ? working.map((n) => (
                    <Row
                      key={n.department}
                      icon={KIND_ICON.post}
                      kind={n.department.charAt(0).toUpperCase() + n.department.slice(1)}
                      title={n.line}
                      meta={<span className="relative inline-block size-1.5 rounded-full bg-success after:absolute after:-inset-[3px] after:animate-live after:rounded-full after:bg-success after:opacity-35 after:content-[''] motion-reduce:after:animate-none"></span>}
                    />
                  ))
                : emptyRow("Nobody is making anything right now.")
              : null}
          </Box>

          {/* The week, every piece with where it stands: what the founder approved stays on the feed. */}
          {step === "waiting" && (drafts.length > 0 || writer.status === "error") ? (
            <>
              <div className={SEC}>
                <h2>This week</h2>
                <span className="text-[12.5px] text-subtle">
                  {drafts.filter((d) => d.column === "scheduled" || d.column === "posted").length} of {drafts.length} approved
                  <span className={cn(segment, "group/pill relative ml-3 align-middle [&>button]:relative [&[data-pill]>button]:!bg-transparent [&[data-pill]>button]:!shadow-none")} role="group" aria-label="This week" data-testid="week-switch">
                    <Pill current={weekView} />
                    <button type="button" aria-pressed={weekView === "list"} onClick={() => setWeekView("list")} data-testid="week-switch-list">
                      List
                    </button>
                    <button type="button" aria-pressed={weekView === "week"} onClick={() => setWeekView("week")} data-testid="week-switch-week">
                      Week
                    </button>
                  </span>
                </span>
              </div>
              {weekView === "week" ? (
                <Suspense fallback={<div className="mb-[26px] flex flex-col gap-1.5 rounded-lg border bg-card p-2" />}>
                  <CalendarView embedded />
                </Suspense>
              ) : (
                <Box testId="feed-week">{writer.status === "error" ? emptyRow("This week could not be read. Refresh to try again.") : drafts.map(weekRow)}</Box>
              )}
            </>
          ) : null}

          {step === "waiting" && leftOver.length > 0 ? (
            <>
              <div className={SEC}>
                <h2>From last week</h2>
                <span className="text-[12.5px] text-subtle">{leftOver.length} not approved yet</span>
              </div>
              <Box testId="feed-left-over">{leftOver.map(weekRow)}</Box>
            </>
          ) : null}

          {step === "waiting" && data && data.log.length > 0 ? (
            <>
              <div className={SEC}>
                <h2>Activity</h2>
                <button type="button" className={SKIP} onClick={openLogs}>
                  All activity
                </button>
              </div>
              <ul className="m-0 mb-[26px] list-none rounded-[10px] border bg-card px-3 py-1 [&>li]:flex [&>li]:items-center [&>li]:gap-2.5 [&>li]:py-2 [&>li]:text-[13.5px] [&>li+li]:border-t [&_.who]:inline-grid [&_.who]:size-[26px] [&_.who]:flex-[0_0_26px] [&_.who]:place-items-center [&_.who]:rounded-full [&_.who]:bg-muted [&_.who]:text-muted-foreground [&_.who_svg]:size-3.5 [&_.who.you]:bg-primary-wash [&_.who.you]:text-primary-text [&_.what]:min-w-0 [&_.what]:flex-auto [&_time]:shrink-0 [&_time]:text-[12.5px] [&_time]:text-subtle" data-testid="feed-activity">
                {data.log.slice(0, 6).map((line) => {
                  // A decision is logged under the department it was for; the line itself starts with "You".
                  const you = line.who === "you" || line.text.startsWith("You ");
                  const who = you ? "You" : (WHO[line.who] ?? line.who);
                  const icon = WHO_ICON[you ? "you" : line.who] ?? WHO_ICON.brain;
                  return (
                  <li key={line.id}>
                    <span className={you ? "who you" : "who"} title={who}>
                      <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                        <path d={icon} />
                      </svg>
                      <span className="sr-only">{who}</span>
                    </span>
                    <span className="what">{line.text}</span>
                    <time dateTime={line.at}>{ago(line.at, now)}</time>
                  </li>
                  );
                })}
              </ul>
            </>
          ) : null}

        </div>
      </main>
    </>
  );
}
