"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { AllowanceBanner, FreeLockedCard, useUsageState } from "@/components/billing/UsageNotice";
import { ApprovalCard } from "@/components/cards/ApprovalCard";
import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { fillChat } from "@/components/dashboard/TodayBlock";
import { useShellState } from "@/components/shell-v2/ShellState";
import { Skeleton } from "@/components/clipping/Skeleton";
import { useScreen } from "@/components/screens/useScreen";
import { PLATFORM_LABEL as SOURCE_LABEL } from "@/lib/cmo/social/conversations";
import type { ApprovalCard as Card } from "@/lib/screens/approval-card";
import type { AgentChannel } from "@/lib/cmo/agent-flags";
import { agentTabHref } from "@/lib/cmo/agent-tabs";
import { alsoGoesTo } from "@/lib/cmo/shared-post";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import type { WriterScreen } from "@/lib/screens/writer";
import { formatWhen, fromLocalInput, localMonday, toLocalInput } from "@/lib/time-zone";

import { KIND_ICON, PLATFORM_ICON } from "./cards";
import { PageHeader } from "./PageHeader";
import { useHeldFirst, useLiveWork } from "./live";
import { Count, useListMotion } from "./motion";
import { PlatformBadge, PlatformMark, hasLogo } from "./platform-logos";
import { whereSaid } from "./LibraryView";
import { useDecide } from "./useDecide";
import { POST_SECTIONS, dayLabel, draftsLeftOver, draftsThisWeek, postSections } from "./week";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, empty, emptyTitle, fieldLabel, segment, surface, surfaceHead } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";

type Draft = WriterScreen["drafts"][number];

const KIND_LABEL: Record<Draft["kind"], string> = { post: "post", caption: "Caption" };
/** A state's words and its chip tone (`.ui-chip[data-tone]`): the accent marks what waits on the founder. */
type Tone = "accent" | "ok" | "warn" | undefined;
const BADGE: Record<Draft["column"], [string, Tone]> = { planned: ["Planned", undefined], waiting: ["Waiting", "accent"], drafting: ["Drafting", undefined], scheduled: ["Scheduled", "ok"], posted: ["Posted", "ok"] };
// The chat passes the platform on to the writer (`create_task` post_platform): X, LinkedIn and Threads (owner, 2026-11-23).
const ASK_KINDS = [
  { id: "post", label: "X post", prompt: "Write an X post" },
  { id: "linkedin", label: "LinkedIn post", prompt: "Write a LinkedIn post" },
  { id: "threads", label: "Threads post", prompt: "Write a Threads post" },
] as const;

/**
 * The one instant a row stands for: when it went or goes out, else the time its waiting card proposes. The list and
 * the "This week" box both read it, in the profile's zone, so they never name two different days (bug 3, 2026-11-28:
 * the box said "FRI" from the plan's day while the list said "Sat 04:00" from the card, in the browser's zone).
 */
const instantOf = (d: Draft, card: Card | undefined): string | null => d.at ?? (card?.body.kind === "post" ? (card.body.proposed?.at ?? null) : null);
const zoned = (iso: string, timezone: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hourCycle: "h23", ...opts }).format(new Date(iso));
/** "Sat 04:00" in the founder's zone, else the plan's day ("Fri", "Mon 16 Nov"). */
const whenOf = (d: Draft, card: Card | undefined, timezone: string) => {
  const at = instantOf(d, card);
  return at ? zoned(at, timezone, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : (dayLabel(d) ?? "");
};
/** A waiting draft whose card is not in the queue says why: held past the day's budget, or no card at all. */
const badgeOf = (d: Draft): [string, Tone] =>
  d.column === "waiting" && d.cardState === "held" ? ["Held", undefined]
  : d.column === "waiting" && d.cardState === "missing" ? ["No card", undefined]
  // An approved post with no connected account never goes out on its own (owner, 2026-11-24).
  : d.column === "scheduled" && d.connected === false ? ["Post it yourself", "warn"]
  : BADGE[d.column];
/** "Open in Composer" (2026-11-25): a post draft opens there with its words, to rework by hand. Facebook joined 2026-12-17. */
const COMPOSE_PLATFORMS = new Set(["x", "threads", "linkedin", "facebook"]);
function composeHref(d: Draft, card: Card | undefined): string | null {
  if (d.kind !== "post" || !COMPOSE_PLATFORMS.has(d.platform)) return null;
  const tab = card?.body.kind === "post" ? (card.body.platforms.find((p) => p.platform === d.platform) ?? card.body.platforms[0]) : undefined;
  const text = tab?.versions[0] ?? d.text ?? "";
  if (!text.trim()) return null;
  // A draft not yet out is replaced by what the founder schedules there; one already posted only lends its words.
  const q = new URLSearchParams({ text });
  if (d.column !== "posted") q.set("replaces", d.id);
  return `${agentTabHref(d.platform as AgentChannel, "composer")}?${q}`;
}
const kindOf = (d: Draft) => (d.kind === "post" ? `${PLATFORM_LABEL[d.platform]} post` : KIND_LABEL[d.kind]);
const iconOf = (d: Draft) => (d.kind === "caption" ? KIND_ICON.price : (PLATFORM_ICON[d.platform] ?? KIND_ICON.post));

/**
 * The Writer agent page (AgentWriter.dc.html). Asking for a post goes through the CMO chat, which shows its price card
 * before anything runs (charge before running). A waiting row opens its real card in place; an approved script offers
 * the phone prompter and the editor.
 */
type Source = NonNullable<Draft["sources"]>[number];

/** "Based on 3 conversations · Reddit, Hacker News": what a post is written from, at a glance in the list. */
export function basedOn(sources: readonly Source[]): string {
  const where = [...new Set(sources.map((s) => SOURCE_LABEL[s.platform]))].join(", ");
  return `Based on ${sources.length} ${sources.length === 1 ? "conversation" : "conversations"} · ${where}`;
}

/**
 * The conversations an open draft is written from: each one's summary and a link to its thread, named by where it was
 * said (never the thread's title), so the founder can read it again before posting.
 */
function SourceList({ sources }: { sources: readonly Source[] }) {
  return (
    <section aria-label="What this post is based on" data-testid="writer-sources" className="flex flex-col gap-1.5 [&_ul]:m-0 [&_ul]:flex [&_ul]:list-none [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:p-0 [&_ul]:text-xs [&_ul]:leading-normal [&_li]:flex [&_li]:items-start [&_li]:gap-2 [&_li>svg]:mt-0.5 [&_li>svg]:flex-none [&_li>span:first-child:not(.pw-sources\_\_text)]:mt-0.5 [&_li>span:first-child]:flex-none">
      <p className="text-xs leading-snug text-muted-foreground">
        {/* The Library is the hook library now (2026-12-20): an older draft's conversations are listed here only. */}
        Written from {sources.length === 1 ? "this conversation" : `these ${sources.length} conversations`}
      </p>
      <ul>
        {sources.map((s) => (
          <li key={s.opportunityId} data-testid="writer-source">
            {hasLogo(s.platform) ? <PlatformMark platform={s.platform} size={14} /> : null}
            <span className="pw-sources__text">
              {s.summary}{" "}
              {s.url ? (
                <a className="text-muted-foreground" href={s.url} target="_blank" rel="noopener noreferrer" data-testid="writer-source-link" >
                  {whereSaid(s)} ↗
                </a>
              ) : (
                <span className="text-muted-foreground">{whereSaid(s)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AgentWriter({ channel }: { channel?: AgentChannel } = {}) {
  const [state, reload] = useScreen("writer");
  const [dash, reloadCards] = useScreen("dashboard");
  const usageState = useUsageState();
  const { focusChat, toast } = useShellState();
  const [showing, setShowing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // A link from Sales ("Used in Post #14", `#post-<id>`) opens that post once the list is in (2026-11-25).
  const linked = useRef(false);
  const [linkGone, setLinkGone] = useState(false);
  const loadedIds = state.status === "ready" ? state.data.drafts.map((d) => d.id).join() : null;
  useEffect(() => {
    if (linked.current || loadedIds === null) return;
    const id = window.location.hash.match(/^#post-([0-9a-f-]{36})$/i)?.[1];
    if (!id) return;
    linked.current = true;
    // Writer lists the last two weeks: an older post linked from Sales says so instead of doing nothing.
    if (!loadedIds.split(",").includes(id)) {
      setLinkGone(true);
      return;
    }
    setPlatform(null);
    setOpen(id);
    requestAnimationFrame(() => document.getElementById(`post-${id}`)?.scrollIntoView({ block: "start" }));
  }, [loadedIds]);
  // An approved post's time opens under its row, from the "Scheduled" button on the row itself (owner, 2026-11-26).
  const [timing, setTiming] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  const [askKind, setAskKind] = useState<(typeof ASK_KINDS)[number]["id"]>("post");
  // The platforms this week's drafts are for: a chip each (as the Calendar's), when there is more than one.
  const [platform, setPlatform] = useState<string | null>(null);
  const data = state.status === "ready" ? state.data : null;
  const queue = dash.status === "ready" ? ((dash.data as { queue: Card[] }).queue ?? []) : [];
  const sample = !(dash.status === "ready" && (dash.live as { queue?: boolean }).queue);
  const onDecide = useDecide(sample, () => {
    reload();
    reloadCards();
  });

  // A draft that lands, or a decision made elsewhere, shows here by itself, and the rows move to where they now belong.
  useLiveWork(() => {
    reload();
    reloadCards();
  }, !sample);

  const timezone = data?.timezone ?? "UTC";
  const liveDrafts = state.status === "ready" && state.live.drafts;
  const drafts = data?.drafts ?? [];
  // On a channel's page every count is that channel's: the line read "2 waiting" over sections that held none.
  const scoped = channel ? drafts.filter((d) => (d.targets?.length ? d.targets.includes(channel) : d.platform === channel)) : drafts;
  const waiting = scoped.filter((d) => d.column === "waiting");
  // Held past the day's ten new cards: the founder's turn tomorrow unless they show it now.
  const held = waiting.filter((d) => d.cardState === "held").length;
  // In review with no live card (cancelled, never raised again): not on Today until the founder asks for it.
  const lost = waiting.filter((d) => d.cardState === "missing").length;
  const approved = draftsThisWeek(scoped).filter((d) => d.column === "scheduled" || d.column === "posted").length;
  const platforms = [...new Set(drafts.map((d) => d.platform))];
  // "This week" is this week's drafts by their day; older ones still open show apart, under "From last week".
  const thisWeek = draftsThisWeek(drafts);
  // A filter whose chips are gone (one platform left, or the chosen one no longer has drafts) no longer applies.
  const active = platform && platforms.length > 1 && platforms.includes(platform as Draft["platform"]) ? platform : null;
  // On a channel agent's page the scope is that channel and nothing else. A core post belongs to every channel in
  // its `targets`, so it shows on each of their pages — one post, one card, approved once (owner, 2026-12-19).
  const onChannel = (d: Draft) => (d.targets?.length ? d.targets.includes(channel!) : d.platform === channel);
  const byPlatform = (list: Draft[]) => (channel ? list.filter(onChannel) : active ? list.filter((d) => d.platform === active) : list);
  // The index (owner, 2026-11-25): New drafts, Approved, Posted, Planned, each post numbered.
  const sections = postSections(byPlatform(drafts));
  // Last week's drafts nobody decided sit in New drafts, marked, so the founder approves or skips them.
  const lastWeek = new Set(draftsLeftOver(drafts).map((d) => d.id));
  const firstWaiting = useHeldFirst([...waiting.filter((d) => d.approvalId), ...waiting.filter((d) => !d.approvalId)].map((d) => d.id));
  const firstOpen = open ?? firstWaiting;
  const rowsRef = useListMotion<HTMLDivElement>({ scope: active ?? "", glow: true });
  // The side card: this week's first seven, in the order they go out.
  const week = thisWeek.slice(0, 7);
  const askPrompt = ASK_KINDS.find((k) => k.id === askKind)!;

  /** Brings a held or lost card into the queue (`approval_show_now`), then reloads so it opens in place. */
  async function showNow(d: Draft) {
    if (!d.ref || showing) return;
    setShowing(d.id);
    try {
      await api("/approvals/show-now", jsonBody({ refKind: d.ref.kind, refId: d.ref.id }));
      setOpen(d.id);
      reload();
      reloadCards();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "That did not go through. Please try again.");
    } finally {
      setShowing(null);
    }
  }

  /** Moves an approved post to another time (`change_time`): the slot asks again on a new card, as the Calendar does. */
  async function move(d: Draft, publishAt: string) {
    if (!d.slotId || saving) return;
    if (!liveDrafts) {
      toast("Sample posts: nothing was moved.");
      return;
    }
    setSaving(d.id);
    try {
      await api(`/schedule/slots/${encodeURIComponent(d.slotId)}`, jsonBody({ action: "change_time", publishAt }));
      toast("New time saved. A new card asks you to approve it.");
      setTiming(null);
      reload();
      reloadCards();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not move it. Please try again.");
    } finally {
      setSaving(null);
    }
  }

  function write() {
    focusChat();
    const prompt = channel ? `Write a ${PLATFORM_LABEL[channel]} post` : askPrompt.prompt;
    fillChat(`${prompt}${ask.trim() ? `: ${ask.trim()}` : "."}`);
    setAsk("");
  }

  const cardOf = (d: Draft) => (d.approvalId ? queue.find((c) => c.id === d.approvalId) : undefined);
  const statusLine = data
    ? [
        waiting.length - held - lost ? `${waiting.length - held - lost} waiting for your OK` : null,
        held ? `${held} held until tomorrow` : null,
        lost ? `${lost} without a card` : null,
        approved ? `${approved} approved this week` : null,
      ]
        .filter(Boolean)
        .join(" · ") || "Nothing waits on you"
    : state.status === "loading"
      ? "Loading…"
      : null;

  const renderRow = (d: Draft) => {
    const card = cardOf(d);
    // A waiting draft always opens: its card, or (held, lost, or not loaded yet) its words and "Show it now".
    const opens = Boolean(card) || d.column === "waiting";
    const [badge, tone] = badgeOf(d);
    const isOpen = opens && firstOpen === d.id;
    // An approved post's state is also the way to its time: the chip is a button, and opens the row's schedule panel.
    const schedules = d.column === "scheduled" && Boolean(d.at);
    const timingOpen = timing === d.id;
    // On a channel's page a core post is that channel's: its logo, its name and its Composer, not its first channel's.
    const shown = channel ? { ...d, platform: channel } : d;
    const compose = composeHref(shown, card);
    return (
      <div key={d.id} className={cn(surface, "overflow-hidden p-0 transition-shadow")} data-motion={d.id} data-active={isOpen || timingOpen || undefined} data-open={isOpen || timingOpen} data-testid="writer-row" data-platform={d.platform} id={`post-${d.id}`}>
        <div className="flex min-w-0 items-center max-sm:flex-wrap">
          <button type="button" className="group/main flex min-h-[52px] min-w-0 flex-auto cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent py-3 pr-2 pl-4 text-left text-inherit outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] data-[static]:cursor-default max-sm:basis-full max-sm:pb-0" onClick={opens ? () => setOpen(isOpen ? "" : d.id) : undefined} aria-expanded={opens ? isOpen : undefined} data-static={opens ? undefined : ""}>
            {/* On a channel's page every row is that channel's: its logo on each said nothing (2026-12-24). */}
            {channel ? null : <span className="inline-flex size-7 flex-none items-center justify-center rounded-md bg-muted text-foreground [&_svg]:size-[15px]">{iconOf(shown)}</span>}
            <span className="flex min-w-0 flex-auto flex-col gap-px">
              <span className="min-w-0 truncate text-sm font-medium group-[:not([data-static])]/main:group-hover/main:text-primary-text max-sm:line-clamp-2 max-sm:whitespace-normal">
                {d.no ? (
                  <span className="mr-1.5 font-medium text-subtle tabular-nums" data-testid="writer-no">
                    #{d.no}
                  </span>
                ) : null}
                {/* The row's icon already shows the platform (28/11 redesign): the words stay for screen readers. */}
                <span className="sr-only">{kindOf(shown)}: </span>
                {d.title}
              </span>
              {lastWeek.has(d.id) && d.column === "waiting" ? (
                <span className="text-xs text-muted-foreground" data-testid="writer-left-over">
                  From last week: approve or skip it
                </span>
              ) : null}
              {channel && alsoGoesTo(d.targets ?? [], channel) ? (
                <span className="text-xs text-muted-foreground" data-testid="writer-also">
                  {alsoGoesTo(d.targets ?? [], channel)}
                </span>
              ) : null}
              {d.sources?.length ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="writer-based-on" title={basedOn(d.sources)}>
                  {[...new Set(d.sources.map((s) => s.platform))].map((p) =>
                    hasLogo(p) ? <PlatformMark key={p} platform={p} size={13} /> : null,
                  )}
                  <span className="sr-only">{basedOn(d.sources)}</span>
                  <span aria-hidden="true">
                    {d.sources.length} {d.sources.length === 1 ? "source" : "sources"}
                  </span>
                </span>
              ) : null}
            </span>
          </button>
          <div className="flex flex-none items-center gap-3 pr-3 max-sm:flex-[1_1_100%] max-sm:flex-wrap max-sm:gap-2 max-sm:pt-1.5 max-sm:pr-3 max-sm:pb-3 max-sm:pl-4">
            {schedules ? (
              <button type="button" className={chip} data-tone={tone} aria-expanded={timingOpen} onClick={() => setTiming(timingOpen ? null : d.id)} data-testid="writer-schedule">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect width="18" height="18" x="3" y="4" rx="2" />
                  <path d="M16 2v4" />
                  <path d="M8 2v4" />
                  <path d="M3 10h18" />
                </svg>
                {badge}
              </button>
            ) : (
              <span className={chip} data-tone={tone}>
                {badge}
              </span>
            )}
            {d.column === "scheduled" && d.postYourself?.length ? (
              <span className="text-xs text-muted-foreground" data-testid="writer-post-yourself">
                post it yourself on {d.postYourself.map((p) => PLATFORM_LABEL[p as keyof typeof PLATFORM_LABEL] ?? p).join(" and ")}
              </span>
            ) : null}
            {/* A waiting draft's card says when it would go out: the row shows that instant, in the founder's zone. */}
            <span className="min-w-[72px] text-right text-xs whitespace-nowrap text-muted-foreground max-sm:min-w-0 max-sm:text-left tabular-nums">{whenOf(d, card, timezone)}</span>
          </div>
        </div>
        {timingOpen ? (
          <SchedulePanel draft={d} timezone={timezone} saving={saving === d.id} onMove={(at) => void move(d, at)} onClose={() => setTiming(null)} channel={channel} />
        ) : null}
        {isOpen && card ? (
          <div className={cn("flex animate-rise flex-col gap-3 border-t p-4", !channel && "sm:pl-[calc(12px+28px+12px)]")}>
            <ApprovalCard card={card} sample={sample} onDecide={onDecide} open />
            {d.sources?.length ? <SourceList sources={d.sources} /> : null}
            {compose ? (
              <Link className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "self-end text-muted-foreground")} href={compose} data-testid="writer-open-composer">
                Open in Composer
              </Link>
            ) : null}
          </div>
        ) : null}
        {isOpen && !card && d.column === "waiting" ? (
          <div className={cn("flex animate-rise flex-col gap-3 border-t p-4", !channel && "sm:pl-[calc(12px+28px+12px)]")} data-testid="writer-show-now">
            {d.text ? <p className="rounded-md border bg-background p-3 text-[15.5px] leading-[1.55] whitespace-pre-line [overflow-wrap:anywhere]">{d.text}</p> : null}
            {d.sources?.length ? <SourceList sources={d.sources} /> : null}
            <p className="text-sm leading-normal text-muted-foreground">
              {d.cardState === "held"
                ? `Held until ${d.heldUntil ? zoned(d.heldUntil, timezone, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "tomorrow"}: you get about ten new cards a day, so the rest wait for the next one.`
                : d.cardState === "missing"
                  ? "Its card is gone, so it is not on Today. Ask for the card again to approve or skip it."
                  : dash.status === "loading"
                    ? "Loading its card…"
                    : "Its card is not on Today yet."}
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {d.ref && (d.cardState === "held" || d.cardState === "missing") ? (
                <button type="button" className={buttonVariants({ variant: "default" })} disabled={showing === d.id} onClick={() => void showNow(d)}>
                  {showing === d.id ? "Bringing it in…" : d.cardState === "held" ? "Show it now" : "Ask for the card again"}
                </button>
              ) : null}
              {compose ? (
                <Link className={buttonVariants({ variant: "outline" })} href={compose} data-testid="writer-open-composer">
                  Open in Composer
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  // Inside a channel agent's page the layout is already the <main> landmark and already carries the page head.
  const Frame = channel ? "div" : "main";
  return (
    <div className={cn("mx-auto flex max-w-[1320px] flex-wrap gap-6 max-sm:gap-4", !channel && "px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8", "text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2")} data-testid="v2-writer">
      <Frame className="min-w-0 flex-[999_1_600px]">
        {channel ? (
          <>
            {/* The lit tab already says Drafts and the head how many wait: only what those two leave out is written. */}
            <h2 className="sr-only">Drafts</h2>
            {held || lost ? <p className="mb-3 text-[13px] text-muted-foreground">{statusLine}</p> : null}
          </>
        ) : (
        <PageHeader
          title="Drafts"
          status={statusLine}
          platforms={[
            { id: "x", label: "X" },
            { id: "linkedin", label: "LinkedIn" },
            { id: "threads", label: "Threads" },
          ]}
        />
        )}

        <AllowanceBanner state={usageState} />
        <FreeLockedCard state={usageState} where="post" />

        <form
          className="mb-6"
          onSubmit={(e) => {
            e.preventDefault();
            write();
          }}
        >
          <label htmlFor="ask-writer" className="sr-only">
            Ask for a post
          </label>
          <div className={cn("flex items-center gap-2 [&>input]:min-w-0 [&>input]:flex-[1_1_0]", !channel && "flex-wrap [&>input]:flex-[1_1_220px]")}>
            <input id="ask-writer" className={cn(inputClassName, "bg-card")} type="text" placeholder="Ask for a post about…" value={ask} onChange={(e) => setAsk(e.target.value)} />
            {/* Which platform, as the platforms' own icons: a toggle each instead of a select (owner, 2026-11-23). */}
            {channel ? null : (
            <span role="group" aria-label="Write for" className={cn(segment, "[&>button]:min-w-9 [&>button]:justify-center [&>button]:gap-1.5 [&>button]:px-2 [&_.pl-badge]:!rounded-[4px]")}>
              {ASK_KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  aria-pressed={askKind === k.id}
                  onClick={() => setAskKind(k.id)}
                  data-testid={`ask-kind-${k.id}`}
                  aria-label={k.label.replace(/ post$/, "")}
                  title={k.label}
                >
                  <PlatformBadge platform={k.id === "post" ? "x" : k.id} size={18} />
                </button>
              ))}
            </span>
            )}
            {/* It fills the chat; the founder sends it there (`fillChat`). "Write it" read as if it wrote at once (28/11). */}
            <button type="submit" className={buttonVariants({ variant: "default" })} title="The request opens in the chat: press Enter there and the draft comes back here.">
              Ask in chat
            </button>
          </div>
        </form>

        {channel ? null : (
        <div className="flex flex-wrap items-end gap-3 border-b [&>[role=tablist]]:border-b-0">
          {platforms.length > 1 ? (
            <div role="group" aria-label="Platform" className="flex min-w-0 flex-wrap items-center gap-2 ml-auto pb-1.5">
              {[null, ...platforms].map((p) => (
                <button
                  key={p ?? "all"}
                  type="button"
                  className={cn(chip, "min-w-8 justify-center px-2")}
                  aria-pressed={active === p}
                  onClick={() => setPlatform(p)}
                  aria-label={p ? PLATFORM_LABEL[p] : undefined}
                  title={p ? PLATFORM_LABEL[p] : undefined}
                >
                  {/* Platforms as their logos, not words (owner, 28/11); the name stays the button's label. */}
                  {p && hasLogo(p) ? <PlatformMark platform={p} size={15} /> : p ? PLATFORM_LABEL[p] : "All"}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        )}

        {state.status === "error" ? <p className="text-sm leading-normal text-muted-foreground mt-4">{state.message}</p> : null}

        {state.status === "loading" ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading your drafts" aria-busy="true">
            <Skeleton height={56} radius={12} />
            <Skeleton height={56} radius={12} />
            <Skeleton height={56} radius={12} />
          </div>
        ) : null}

        {data ? (
          <div ref={rowsRef} className="relative flex min-w-0 flex-col gap-6">
            {linkGone ? (
              <p className="text-sm leading-normal text-muted-foreground" role="status" data-testid="writer-link-gone">
                That post is older than two weeks, so it is not listed here.
              </p>
            ) : null}
            {(channel ? scoped : drafts).length === 0 ? (
              <div className={cn(surface, empty)}>
                <p className={emptyTitle}>{channel ? `No ${PLATFORM_LABEL[channel]} drafts yet` : "No posts yet"}</p>
                {channel ? <p>Ask for one above, or see what is planned in the Calendar.</p> : null}
              </div>
            ) : null}
            {/* Four stacked sections made this page 2.6 screens (owner, 2026-12-13). An empty one is its heading and
                nothing else, and the planned week — nothing in it to act on — opens only when it is asked for, so
                what waits on the founder is what they land on. */}
            {drafts.length
              ? POST_SECTIONS.map(({ id, label, empty }) => {
                  const rows = sections[id];
                  const head = (
                    <>
                      <span>{label}</span>
                      <Count value={rows.length} className="text-muted-foreground" />
                    </>
                  );
                  // An empty section is noise on a channel's page; the index keeps its headings elsewhere.
                  if (!rows.length && channel) return null;
                  if (!rows.length) {
                    return (
                      <section key={id} className="[&>h2]:m-0 [&>h2]:font-medium" aria-label={label} data-testid={`writer-section-${id}`}>
                        <h2 className="mb-2 flex items-baseline gap-2 text-sm font-semibold">
                          {head}
                          <span className="text-sm leading-normal text-subtle font-normal">{active ? `No ${PLATFORM_LABEL[active as Draft["platform"]]} posts` : empty}</span>
                        </h2>
                      </section>
                    );
                  }
                  if (id === "planned") {
                    return (
                      <details key={id} className="group/section [&>summary]:cursor-pointer [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>summary]:after:ml-auto [&>summary]:after:font-normal [&>summary]:after:content-['Show'] [&[open]>summary]:after:content-['Hide']" data-testid={`writer-section-${id}`}>
                        <summary className="mb-2 flex items-baseline gap-2 text-sm font-semibold">{head}</summary>
                        <div className="flex flex-col gap-2">{rows.map(renderRow)}</div>
                      </details>
                    );
                  }
                  return (
                    <section key={id} className="group/section [&>summary]:cursor-pointer [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>summary]:after:ml-auto [&>summary]:after:font-normal [&>summary]:after:content-['Show'] [&[open]>summary]:after:content-['Hide']" aria-label={label} data-testid={`writer-section-${id}`}>
                      <h2 className="mb-2 flex items-baseline gap-2 text-sm font-semibold">{head}</h2>
                      <div className="flex flex-col gap-2">{rows.map(renderRow)}</div>
                    </section>
                  );
                })
              : null}
          </div>
        ) : null}

      </Frame>

      <aside className={cn("flex flex-[1_1_300px] flex-col gap-4 max-sm:max-w-none empty:hidden", !channel && "max-w-[360px]")}>
        {/* On a channel's page the week is its Calendar tab, one click away; only the voice stays here. */}
        {channel ? null : (
        <section className={surface} aria-labelledby="writer-week-title">
          <div className={surfaceHead}>
            <h2 id="writer-week-title">This week</h2>
            {channel ? (
              <Link href={agentTabHref(channel, "calendar")} className="text-xs leading-snug">
                Week view
              </Link>
            ) : null}
          </div>
          {week.length === 0 ? <p className="text-sm leading-normal text-muted-foreground">Nothing this week.</p> : null}
          {week.length ? (
            <ul className="m-0 list-none p-0 [&_li]:flex [&_li]:min-h-[34px] [&_li]:items-center [&_li]:gap-2 [&_li]:border-b [&_li]:text-[13.5px] [&_li:last-child]:border-b-0">
              {week.map((d) => {
                const card = cardOf(d);
                const at = instantOf(d, card);
                const done = d.column === "posted" || d.column === "scheduled";
                return (
                  <li key={d.id} data-testid="writer-week-day">
                    {/* The same instant as the row's, in the founder's zone: day and time, never the plan's day alone. */}
                    <span className="w-[76px] flex-none text-xs text-muted-foreground tabular-nums">{at ? zoned(at, timezone, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : (d.dayText ?? "").slice(0, 3)}</span>
                    <span className="size-1.5 flex-none rounded-full bg-primary data-[done]:bg-success" data-done={done || undefined} aria-hidden="true"></span>
                    <span className="min-w-0 flex-auto truncate [&_svg]:mr-1.5 [&_svg]:align-[-2px]">
                      {hasLogo(d.platform) ? <PlatformMark platform={d.platform} size={13} /> : null}
                      <span className={hasLogo(d.platform) ? "sr-only" : undefined}>{kindOf(d)}</span>
                      {hasLogo(d.platform) ? <span aria-hidden="true">{d.title}</span> : null}
                    </span>
                    <span className="text-xs leading-snug text-muted-foreground">{badgeOf(d)[0].toLowerCase()}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
        )}
        {channel && !data?.voice.wordsCut.length && !data?.voice.lines.length ? null : (
        <section className={surface} aria-labelledby="writer-voice-title">
          <div className={surfaceHead}>
            <h2 id="writer-voice-title">Your voice</h2>
          </div>
          {data?.voice.wordsCut.length ? (
            <div className="mt-3">
              <p className={fieldLabel}>Words you cut</p>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {data.voice.wordsCut.map((w) => (
                  <span key={w} className={cn(chip, "line-through")}>
                    {w}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {data?.voice.lines.length ? (
            <div className="mt-3">
              <p className={fieldLabel}>Rules it keeps</p>
              <ul className="m-0 pl-[18px] text-[13.5px] leading-relaxed">
                {data.voice.lines.slice(0, 4).map((l) => (
                  <li key={l.text}>{l.text}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
        )}
      </aside>
    </div>
  );
}

/**
 * An approved post's time, under its row: when it goes out in the founder's zone, a picker that moves it
 * (`change_time`, which asks again on a new card, as the Calendar does), and the week it sits in.
 */
function SchedulePanel({ draft, timezone, saving, onMove, onClose, channel }: { draft: Draft; timezone: string; saving: boolean; onMove: (at: string) => void; onClose: () => void; channel?: AgentChannel }) {
  const initial = toLocalInput(draft.at!, timezone);
  const [value, setValue] = useState(initial);
  const at = fromLocalInput(value, timezone);
  const platform = PLATFORM_LABEL[draft.platform];
  return (
    <div className={cn("flex animate-rise flex-col gap-3 border-t p-4", !channel && "sm:pl-[calc(12px+28px+12px)]")} data-testid="writer-schedule-panel">
      <p className="text-sm leading-normal">
        Goes out <b className="tabular-nums">{formatWhen(draft.at!, timezone)}</b> <span className="text-muted-foreground">· {platform} · {timezone}</span>
      </p>
      {draft.connected === false ? (
        <p className="text-sm leading-normal text-muted-foreground" data-testid="writer-not-connected">
          No {platform} account is connected, so this does not go out on its own. Post it yourself at this time, or connect {platform} and it goes out by itself.
        </p>
      ) : null}
      {draft.slotId ? (
        <div>
          <label className={fieldLabel} htmlFor={`writer-at-${draft.id}`}>
            New time ({timezone})
          </label>
          <input id={`writer-at-${draft.id}`} className={cn(inputClassName, "w-auto max-w-full")} type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} data-testid="writer-time-input" />
        </div>
      ) : (
        <p className="text-sm leading-normal text-muted-foreground">Its time is set in the calendar.</p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {draft.slotId ? (
          <button type="button" className={buttonVariants({ variant: "default" })} disabled={saving || !at || value === initial} onClick={() => at && onMove(at)} data-testid="writer-save-time">
            {saving ? "Saving…" : "Save the time"}
          </button>
        ) : null}
        <Link className={buttonVariants({ variant: "outline" })} href={`${agentTabHref((channel ?? (draft.platform as AgentChannel)), "calendar")}?from=${localMonday(Date.parse(draft.at!), timezone)}`} data-testid="writer-in-calendar">
          See it in the calendar
        </Link>
        <button type="button" className={buttonVariants({ variant: "ghost" })} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
