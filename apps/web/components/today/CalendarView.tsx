"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";

import { AllowanceBanner, FreeLockedCard, useUsageState } from "@/components/billing/UsageNotice";
import { ApprovalCard } from "@/components/cards/ApprovalCard";
import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Skeleton } from "@/components/clipping/Skeleton";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { postsOn } from "@/lib/cmo/posting-plan";
import { PLATFORM_LABEL, type SlotStatus } from "@/lib/screens/common";
import type { ApprovalCard as Card } from "@/lib/screens/approval-card";
import type { ScheduleScreen } from "@/lib/screens/schedule";

import { useLiveWork } from "./live";
import { Pill, useListMotion } from "./motion";
import { PageHeader } from "./PageHeader";
import { planSummary } from "./plan-summary";
import { SamplePosts } from "./SamplePosts";
import { useDecide } from "./useDecide";
import { PlatformMark, hasLogo } from "./platform-logos";

import { Button, buttonVariants } from "@/components/shadcn/button";
import { chip, fieldLabel, segment } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { Textarea } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";

/**
 * A slot, or a draft still waiting for the founder's OK drawn at the time its card proposes (`ghost`), or a post nobody
 * wrote yet, which has a day (`day`) and the time it is likely to get, if any is left (`about`). `also`: every platform a
 * post they share goes to.
 */
type Slot = ScheduleScreen["slots"][number] & { ghost?: boolean; day?: string; about?: boolean; bare?: boolean; writing?: boolean; also?: Platform[] };
type Platform = ScheduleScreen["slots"][number]["where"]["platform"];
const platformsOf = (s: Slot): Platform[] => s.also ?? [s.where.platform];
const DAY_MS = 86_400_000;

/** The artboard's four states (Calendar.dc.html legend), from the slot statuses. */
type Tone = "accent" | "ok" | "warn" | "danger" | undefined;
const ST: Record<SlotStatus, [string, Tone]> = {
  proposed: ["Waiting on you", "accent"],
  waiting_founder: ["Waiting on you", "accent"],
  scheduled: ["Scheduled", undefined],
  posted: ["Posted", "ok"],
  failed: ["Failed", "danger"],
};

/**
 * The artboard's channel chips, one per platform a post can still go to (`CONNECTABLE_PLATFORMS`). TikTok and
 * Instagram left in wave 4b, YouTube on 2026-11-22: a slot made before still shows under All.
 */
const CHANS = [
  { id: "all", label: "All", platforms: null },
  { id: "x", label: "X", platforms: ["x"] },
  { id: "linkedin", label: "LinkedIn", platforms: ["linkedin"] },
  { id: "threads", label: "Threads", platforms: ["threads"] },
  { id: "facebook", label: "Facebook", platforms: ["facebook"] },
] as const;
type ChanId = (typeof CHANS)[number]["id"];

/**
 * A slot's legend state. An approved post whose platform has no connected account never goes out on its own (owner,
 * 2026-11-24: "Scheduled" there made a founder think it would): it says the founder posts it.
 */
const unposted = (s: Slot) => s.status === "scheduled" && s.connected === false;
/** The states a week shows only as a coloured edge on the post, with the word kept for screen readers. */
const QUIET: ReadonlySet<string> = new Set(["Scheduled", "Posted", "Planned"]);
const stOf = (s: Slot): [string, Tone] => (s.day ? (s.writing ? ["Being written", "accent"] : ["Planned", s.bare ? "warn" : undefined]) : unposted(s) ? ["Post it yourself", "warn"] : ST[s.status]);

/** Slots that have not started posting can move (the same rule as before the redesign). A waiting draft moves on its card. */
const MOVABLE: ReadonlySet<SlotStatus> = new Set(["proposed", "waiting_founder", "scheduled"]);
const movable = (s: Slot) => (s.day ? !s.writing : !s.ghost && MOVABLE.has(s.status));
/** How far ahead a planned post can go (SQL `move_planned_post`). */
const PLAN_AHEAD = 13;

/**
 * The Calendar's Week / Month switch (owner, 2026-11-29: Drafts, Calendar and Plan became Post's tabs, so this only
 * picks the span). Links, so each span has its address (`?range=month`) and Back works.
 */
function RangeSwitch({ current, from }: { current: "week" | "month"; from?: string | null }) {
  // The calendar has no page of its own any more: it is a tab of a channel agent and a block on the Feed, so the
  // span switch keeps whatever path is showing it and changes only the query (owner, 2026-12-19).
  const here = usePathname();
  const week = from ? `${here}?from=${from}` : here;
  const month = `${here}?${new URLSearchParams({ ...(from ? { from } : {}), range: "month" })}`;
  return (
    <nav aria-label="Calendar span" className={cn(segment, "group/pill relative [&>a]:relative [&[data-pill]>a]:!bg-transparent [&[data-pill]>a]:!shadow-none")} data-testid="post-view-switch">
      <Pill current={current} />
      <Link href={week} aria-current={current === "week" ? "page" : undefined} scroll={false}>
        Week
      </Link>
      <Link href={month} aria-current={current === "month" ? "page" : undefined} scroll={false}>
        Month
      </Link>
    </nav>
  );
}

/**
 * The drafts that wait for the founder's OK, at the time their card proposes (bug 4, 2026-11-28): only approved slots
 * were drawn, so a week with a draft waiting for today looked empty and "Waiting on you" matched nothing. A card that
 * already has a slot on the week is that slot, not a second item.
 */
function waitingDrafts(queue: Card[], slots: readonly Slot[], from: string, to: string): Slot[] {
  const taken = new Set(slots.flatMap((s) => (s.approvalId ? [s.approvalId] : [])));
  return queue.flatMap((c) => {
    if (c.body.kind !== "post" || !c.body.proposed || taken.has(c.id)) return [];
    const { at, platform, handle } = c.body.proposed;
    // One draft for X and Threads is one item, on both channels' weeks.
    const also = [platform, ...(c.body.targets ?? []).map((t) => t.platform).filter((p) => p !== platform)];
    const t = Date.parse(at);
    if (!(t >= Date.parse(from) && t < Date.parse(to))) return [];
    return [{ id: `draft-${c.id}`, at, where: { platform, handle: handle ?? "" }, title: c.title, status: "waiting_founder" as const, note: null, approvalId: c.id, ghost: true, also }];
  });
}

/** The week's posts nobody wrote yet. Noon stands in for a time they do not have. */
const PLAN_ID = "plan-";
const plannedPosts = (planned: ScheduleScreen["planned"]): Slot[] =>
  planned.map((p) => ({ id: `${PLAN_ID}${p.id}`, at: p.at ?? `${p.day}T12:00:00Z`, about: p.at !== null, writing: p.writing, day: p.day, where: { platform: p.platforms[0]!, handle: "" }, title: p.title ?? "No idea yet", status: "scheduled" as const, note: null, approvalId: null, ghost: true, bare: p.title === null, also: p.platforms }));

function inZone(timezone: string) {
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" });
  const clockFmt = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  /** Minutes since local midnight. */
  const minutes = (t: number) => {
    const parts = Object.fromEntries(clockFmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    return Number(parts.hour) * 60 + Number(parts.minute);
  };
  return { dayKey: (t: string | number | Date) => dayFmt.format(new Date(t)), time: (t: string) => timeFmt.format(new Date(t)), minutes };
}
const keyDate = (key: string) => new Date(`${key}T12:00:00Z`);
const addDays = (key: string, n: number) => new Date(keyDate(key).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const label = (key: string, opts: Intl.DateTimeFormatOptions) => keyDate(key).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });

/** Moves an instant to another calendar day in the founder's zone, keeping its time of day. */
function sameTimeOn(at: string, fromKey: string, toKey: string, minutesOf: (t: number) => number): string {
  const was = Date.parse(at);
  const moved = was + (keyDate(toKey).getTime() - keyDate(fromKey).getTime());
  // Whole days of 24 hours land an hour off across a daylight-saving change: put the local clock back where it was.
  let drift = minutesOf(was) - minutesOf(moved);
  if (drift > 720) drift -= 1440;
  if (drift < -720) drift += 1440;
  // To the minute, as the route asks (`approval-card.ts` refuses fractions of a second): `toISOString` writes ".000".
  return new Date(moved + drift * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The grid by its own width. A week is seven columns from 760 px, a list of days below. A month is a grid from 480 px,
 * whose posts show only their logo and time until 760 px, and a list on a phone.
 */
const LIST_DAY = "grid scroll-mt-4 grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 border-b px-3 py-3 last:border-b-0";
const GRID = {
  week: {
    box: "@min-[760px]/cal:grid @min-[760px]/cal:grid-cols-7",
    day: cn(LIST_DAY, "data-[empty]:py-1.5 @max-[760px]/cal:data-[past]:data-[empty]:hidden @min-[760px]/cal:flex @min-[760px]/cal:min-h-60 @min-[760px]/cal:flex-col @min-[760px]/cal:gap-1.5 @min-[760px]/cal:border-r @min-[760px]/cal:border-b-0 @min-[760px]/cal:px-1.5 @min-[760px]/cal:py-2 @min-[760px]/cal:last:border-r-0"),
    head: "leading-6 @min-[760px]/cal:justify-between @min-[760px]/cal:border-b @min-[760px]/cal:px-1 @min-[760px]/cal:pb-1",
    title: "",
  },
  month: {
    box: "@min-[480px]/cal:grid @min-[480px]/cal:grid-cols-7",
    day: cn(LIST_DAY, "data-[empty]:py-1 @min-[480px]/cal:data-[empty]:py-2 @min-[480px]/cal:flex @min-[480px]/cal:min-h-28 @min-[480px]/cal:flex-col @min-[480px]/cal:gap-1.5 @min-[480px]/cal:border-r @min-[480px]/cal:px-1.5 @min-[480px]/cal:py-2 @min-[480px]/cal:nth-[7n]:border-r-0 @min-[480px]/cal:nth-[n+22]:border-b-0"),
    head: "leading-6 @min-[480px]/cal:justify-between @min-[480px]/cal:px-1",
    title: "@min-[480px]/cal:@max-[760px]/cal:hidden",
  },
} as const;

/**
 * Calendar (Calendar.dc.html): the week of slots, a chip per channel, the picked slot in the drawer on the right. A card
 * dragged to another day keeps its time and asks again (`change_time` gives it a new card, as before); Move sets an exact
 * time. SQL checks the posting rules and says why when it refuses. Drafts still waiting for the founder's OK show at
 * their proposed time, dashed, and open their card; posts not written yet show about when they would go out, and the founder
 * moves them to another day or writes their idea here.
 */
export function CalendarView({ channel, embedded = false }: { channel?: string; embedded?: boolean } = {}) {
  // `?from=YYYY-MM-DD` opens that week (a card's "See it in the calendar", the old Schedule screen's links);
  // `?range=month` the four weeks from it (Post's view switch).
  const params = useSearchParams();
  const asked = params.get("from");
  const range: "week" | "month" = params.get("range") === "month" ? "month" : "week";
  const usageState = useUsageState();
  const askedWeek = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : null;
  const [from, setFrom] = useState<string | null>(askedWeek);
  // A link to another week while the Calendar is open (the component stays mounted) moves it there too.
  useEffect(() => {
    if (askedWeek) setFrom(askedWeek);
  }, [askedWeek]);
  const [state, reload] = useScreen("schedule", { ...(from ? { from } : {}), ...(range === "month" ? { range: "month" } : {}) });
  // The cards that wait, so a picked slot shows its post, versions and actions in the drawer (Calendar.dc.html).
  const [dash, reloadCards] = useScreen("dashboard");
  const { toast } = useShellState();
  const [chan, setChan] = useState<ChanId>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  /** The day a dragged post is over. */
  const [over, setOver] = useState<string | null>(null);
  const [moved, setMoved] = useState<Record<string, string>>({});
  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" && state.live.slots;
  // A planned post stays where it was dropped until the week is read again, which knows both days of a swap.
  useEffect(() => setMoved({}), [data]);
  const zone = useMemo(() => inZone(data?.timezone ?? "UTC"), [data?.timezone]);

  const start = data ? zone.dayKey(data.from) : null;
  const end = data ? addDays(zone.dayKey(data.to), -1) : null;
  const days = start ? Array.from({ length: range === "month" ? 28 : 7 }, (_, i) => addDays(start, i)) : [];
  const today = zone.dayKey(Date.now());
  // A channel agent's own week (owner, 2026-12-19). Not through CHANS: those chips only ever listed X,
  // LinkedIn and Threads, and Facebook and Reddit have agent pages too.
  const only = channel ? [channel] : (CHANS.find((c) => c.id === chan)?.platforms ?? null);
  const queue = dash.status === "ready" ? ((dash.data as { queue: Card[] }).queue ?? []) : [];
  const sampleCards = !(dash.status === "ready" && (dash.live as { queue?: boolean }).queue);
  const allSlots: Slot[] = data ? [...data.slots, ...waitingDrafts(queue, data.slots, data.from, data.to), ...plannedPosts(data.planned)] : [];
  const slots = allSlots.filter((s) => !only || platformsOf(s).some((p) => (only as readonly string[]).includes(p))).map((s) => (!moved[s.id] ? s : s.day ? { ...s, day: moved[s.id]! } : { ...s, at: moved[s.id]! }));
  const onDecide = useDecide(sampleCards, () => {
    reload();
    reloadCards();
  });
  // A post written, approved or sent while the week is open moves on it by itself.
  useLiveWork(() => {
    reload();
    reloadCards();
  }, live);
  const gridRef = useListMotion<HTMLDivElement>({ scope: `${data?.from}/${range}/${chan}`, glow: true });
  // Nothing is open until the founder picks an item: the detail opens over the chat column (one working screen), and
  // Close now closes it. Before, the first waiting item was always shown and Close fell back to it.
  const open = picked ? (slots.find((s) => s.id === picked) ?? null) : null;
  // The panel's code comes right after the page, so the first tap opens it without a wait.
  useEffect(() => void loadSlotSheet(), []);
  // What the panel showed last stays in it while it slides away.
  const shown = useRef<Slot | null>(null);
  if (open) shown.current = open;
  const sel = open ?? shown.current;
  const selCard = sel?.approvalId ? queue.find((c) => c.id === sel.approvalId) : undefined;

  async function move(slot: Slot, publishAt: string) {
    if (!live) {
      toast("Sample calendar: nothing was moved.");
      return;
    }
    setMoved((m) => ({ ...m, [slot.id]: publishAt }));
    try {
      await api(`/schedule/slots/${encodeURIComponent(slot.id)}`, jsonBody({ action: "change_time", publishAt }));
      toast("New time saved. A new card asks you to approve it.");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not move it. Please try again.");
    } finally {
      setMoved((m) => {
        const { [slot.id]: _, ...rest } = m;
        return rest;
      });
      reload();
    }
  }

  /** A post nobody wrote yet: it changes days with the one that is there. */
  async function movePlanned(slot: Slot, day: string) {
    setMoving(null);
    if (!live) return toast("Sample calendar: nothing was moved.");
    // Both sides of a swap move at once, as SQL will do it.
    const there = allSlots.find((s) => s.day === day && !s.writing && platformsOf(s).join() === platformsOf(slot).join());
    setMoved((m) => ({ ...m, [slot.id]: day, ...(there ? { [there.id]: slot.day! } : {}) }));
    try {
      const { swapped } = await api<{ swapped: boolean }>(`/cmo/planned/${encodeURIComponent(slot.id.slice(PLAN_ID.length))}`, jsonBody({ action: "move", day }));
      toast(swapped ? "The two posts changed days." : "Moved.");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not move it. Please try again.");
      setMoved({});
    }
    reload();
  }

  async function writeIdea(slot: Slot, idea: string): Promise<boolean> {
    if (!live) {
      toast("Sample calendar: nothing was saved.");
      return true;
    }
    try {
      await api(`/cmo/planned/${encodeURIComponent(slot.id.slice(PLAN_ID.length))}`, jsonBody({ action: "edit", idea }));
      toast("Saved. Ferreto writes the post from your idea.");
      reload();
      return true;
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save it. Please try again.");
      return false;
    }
  }

  function drop(event: DragEvent, key: string) {
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData("text/plain");
    const slot = slots.find((s) => s.id === id);
    if (!slot || !movable(slot)) return;
    if (slot.day) {
      if (slot.day !== key) void movePlanned(slot, key);
      return;
    }
    const fromKey = zone.dayKey(slot.at);
    if (fromKey !== key) void move(slot, sameTimeOn(slot.at, fromKey, key, zone.minutes));
  }

  const span = start && end ? (range === "month" ? `${label(start, { day: "numeric", month: "short" })} – ${label(end, { day: "numeric", month: "short", year: "numeric" })}` : `${label(start, { day: "numeric" })} – ${label(end, { day: "numeric", month: "long" })}`) : null;
  const step = (dir: -1 | 1) => start && setFrom(addDays(start, dir * (range === "month" ? 28 : 7)));
  const chanName = (s: Slot) => platformsOf(s).map((p) => PLATFORM_LABEL[p]).join(" and ");
  const dayOf = (s: Slot) => s.day ?? zone.dayKey(s.at);
  const daysAhead = data ? Array.from({ length: PLAN_AHEAD + 1 }, (_, i) => addDays(today, i)).filter((d) => postsOn(data.postingPlan, keyDate(d).getUTCDay())) : [];
  const bare = slots.filter((s) => s.bare && !s.writing).length;
  const waitingCount = slots.filter((s) => s.status === "waiting_founder" || s.status === "proposed").length;
  const status = data
    ? // Only what asks for something: the count that waits, and the zone when it is not the one this screen is in.
      [waitingCount ? `${waitingCount} waiting on you` : null, data.timezone !== localZone() ? `times in ${data.timezone}` : null].filter(Boolean).join(" · ") || null
    : state.status === "loading"
      ? "Loading the week…"
      : null;

  // The calendar is a tab or a block on another page now, never the page itself (2026-12-19).
  const Frame = channel || embedded ? "div" : "main";
  return (
    <div className="flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2" data-testid="v2-schedule" data-range={range}>
      <Frame className={cn("flex min-w-0 flex-auto flex-col gap-4", !channel && !embedded && "px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8")}>
        {/* On a channel's page the lit tab says Calendar and the head how many wait: the week itself is the title. */}
        <PageHeader title={channel ? (span ?? "Calendar") : "Calendar"} level={channel || embedded ? "h2" : "h1"} status={channel ? (data && data.timezone !== localZone() ? `Times in ${data.timezone}` : null) : status} className="mb-0 max-sm:mb-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 [&>nav]:flex-none">
              <RangeSwitch current={range} from={from} />
              <button type="button" className={buttonVariants({ variant: "outline", size: "icon-sm" })} aria-label={range === "month" ? "Previous month" : "Previous week"} onClick={() => step(-1)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
              <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => setFrom(null)}>
                Today
              </button>
              <button type="button" className={buttonVariants({ variant: "outline", size: "icon-sm" })} aria-label={range === "month" ? "Next month" : "Next week"} onClick={() => step(1)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
              {span && !channel ? <span className="ml-2 text-[15.5px] font-semibold tabular-nums max-sm:order-first max-sm:mb-1 max-sm:ml-0 max-sm:w-full">{span}</span> : null}
            </div>
            {channel ? null : (
            <div role="group" aria-label="Platform" className="flex min-w-0 flex-wrap items-center gap-2">
              {CHANS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={cn(chip, "min-w-8 justify-center px-2")}
                  aria-pressed={chan === c.id}
                  onClick={() => setChan(c.id)}
                  aria-label={c.id === "all" ? undefined : c.label}
                  title={c.id === "all" ? undefined : c.label}
                >
                  {c.id !== "all" && hasLogo(c.id) ? <PlatformMark platform={c.id} size={15} /> : c.label}
                </button>
              ))}
            </div>
            )}
          </div>
        </PageHeader>

        <AllowanceBanner state={usageState} />
        <FreeLockedCard state={usageState} where="post" />
        {/* A free account cannot connect, so nothing is written for it: fixed samples show what Post makes instead. */}
        {live && usageState?.plan === "free" && data && !data.accounts.some((a) => a.status === "connected") ? <SamplePosts /> : null}

        {state.status === "error" ? <p className="text-sm leading-normal text-muted-foreground">{state.message}</p> : null}

        {data ? (
          <>
            {bare ? (
              <p className="flex flex-wrap items-center gap-x-1.5 px-0.5 text-[13px] leading-snug text-muted-foreground" data-testid="calendar-missing">
                {bare} {bare === 1 ? "post has" : "posts have"} no idea yet.
                {data.hasTopics ? <Link href="/app/library">Add some</Link> : <Link href="/app/business?d=post_plan">Set your 3 topics</Link>}
              </p>
            ) : null}
            {/* No legend or hint line (28/11 redesign): each post says its own state, and a movable one says "drag" in its
                tooltip. The calendar's own width decides its shape, not the window's: beside the agent's panel and the
                chat, seven columns broke words in two (owner, 2026-12-23), so a narrow week reads as a list of days. */}
            <div className="@container/cal">
              {range === "week" ? <WeekStrip days={days} today={today} slots={slots} dayOf={dayOf} /> : null}
              <div ref={gridRef} key={`${data.from}/${range}`} className={cn("relative animate-rise overflow-hidden rounded-lg border bg-card", GRID[range].box)} data-range={range} data-testid="calendar-grid">
                {days.map((key) => {
                  const items = slots.filter((s) => dayOf(s) === key).sort((a, b) => Number(!!a.day && !a.about) - Number(!!b.day && !b.about) || zone.time(a.at).localeCompare(zone.time(b.at)));
                  const off = !items.length && key >= today && !postsOn(data.postingPlan, keyDate(key).getUTCDay());
                  return (
                    <div
                      key={key}
                      className={cn("group/day min-w-0 transition-colors duration-200 data-[over]:bg-primary-wash", GRID[range].day)}
                      data-today={key === today || undefined}
                      data-past={key < today || undefined}
                      data-empty={items.length ? undefined : ""}
                      data-over={over === key || undefined}
                      data-day={key}
                      data-testid="calendar-day"
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (over !== key) setOver(key);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                      }}
                      onDrop={(e) => drop(e, key)}
                    >
                      <div className={cn("flex items-baseline gap-1.5 text-xs text-muted-foreground", GRID[range].head)}>
                        <span className="w-6 max-sm:text-[11px]">{label(key, { weekday: "short" })}</span>
                        <b className="min-w-6 rounded-sm px-1 text-center text-sm font-semibold text-foreground tabular-nums group-data-[past]/day:text-muted-foreground group-data-[today]/day:bg-primary group-data-[today]/day:text-primary-foreground">{label(key, { day: "numeric" })}</b>
                      </div>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        {off ? <span className="px-1 text-xs leading-6 text-muted-foreground">No posts</span> : null}
                        {items.map((e) => {
                          const [stLabel, tone] = stOf(e);
                          return (
                            <button
                              key={e.id}
                              type="button"
                              // A fill says who it is with: the accent waits on the founder, plain is settled, dashed is not written yet.
                              className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-md border bg-background px-2.5 py-2 text-left text-inherit outline-none transition-[background-color,border-color,opacity] hover:border-input focus-visible:ring-[3px] focus-visible:ring-ring/50 active:opacity-70 aria-pressed:border-primary aria-pressed:shadow-[0_0_0_1px_var(--accent)] data-[ghost=planned]:border-dashed data-[ghost=planned]:border-input data-[ghost=planned]:bg-transparent data-[tone=accent]:border-transparent data-[tone=accent]:bg-primary-wash data-[tone=danger]:border-transparent data-[tone=danger]:bg-destructive-wash data-[tone=warn]:border-transparent data-[tone=warn]:bg-warning-wash [&[draggable=true]]:cursor-grab"
                              data-motion={e.id.replace(/^draft-/, "")}
                              data-slot-id={e.ghost ? undefined : e.id}
                              data-ghost={e.day ? "planned" : e.ghost ? "draft" : undefined}
                              data-testid={e.day ? "calendar-planned" : e.ghost ? "calendar-waiting-draft" : undefined}
                              aria-pressed={open?.id === e.id}
                              data-tone={tone}
                              title={`${e.title}. ${stLabel}${movable(e) ? ", drag to another day to move it" : ""}.`}
                              draggable={movable(e)}
                              onDragStart={(ev) => ev.dataTransfer.setData("text/plain", e.id)}
                              onDragEnd={() => setOver(null)}
                              onClick={() => (setPicked(e.id), setMoving(null))}
                            >
                              <span className="inline-flex min-w-0 flex-wrap items-center gap-x-[5px] gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                                {platformsOf(e).map((p) => (hasLogo(p) ? <PlatformMark key={p} platform={p} size={13} /> : null))}
                                {e.day && !e.about ? null : (
                                  <span>
                                    {e.day ? <span className="sr-only">about </span> : null}
                                    {e.day ? <span aria-hidden="true">~</span> : null}
                                    {zone.time(e.at)}
                                  </span>
                                )}
                                <span className={hasLogo(e.where.platform) ? "sr-only" : undefined}> · {chanName(e)}</span>
                              </span>
                              <span className={cn("line-clamp-2 text-[13px] leading-[1.35] break-words @max-[760px]/cal:text-sm hyphens-auto data-[bare]:text-muted-foreground", GRID[range].title)} lang="en" data-bare={e.bare || undefined}>
                                {e.title}
                              </span>
                              {/* Scheduled, Posted and Planned are the calm states: a coloured edge says them; the rest ask for the founder. */}
                              {QUIET.has(stLabel) ? (
                                <span className="sr-only" data-testid="slot-state">
                                  {stLabel}
                                </span>
                              ) : (
                                <span className={cn("flex min-w-0 items-center gap-1", GRID[range].title)}>
                                  {e.status === "failed" ? <FailedMark /> : null}
                                  <span className="truncate text-[11px] font-medium text-muted-foreground data-[tone=accent]:text-primary-text data-[tone=danger]:text-destructive data-[tone=ok]:text-success data-[tone=warn]:text-warning" data-tone={tone} data-testid="slot-state">
                                    {stLabel}
                                  </span>
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}

        {state.status === "loading" ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading the calendar" aria-busy="true">
            <Skeleton height={64} radius={12} />
            <Skeleton height={280} radius={12} />
          </div>
        ) : null}
        {!slots.length && state.status !== "loading" ? (
          <p className="text-sm leading-normal text-muted-foreground px-0.5" data-testid="calendar-empty">
            {/* Until the week is read, "nothing on the calendar" would be a guess. */}
            {data ? `Nothing on the calendar this ${range}.` : null}
          </p>
        ) : null}

        {data ? (
          // The Calendar says what the plan is and links to what to write; the counts and days are in the agent's own panel.
          <p className="text-sm leading-normal text-muted-foreground m-0 px-0.5" data-testid="calendar-plan-line">
            Plan: {planSummary(data.postingPlan, data.accounts)} · <Link href="/app/business?d=post_plan">Edit plan →</Link>
          </p>
        ) : null}
      </Frame>

      {/* Over the page, not beside the grid: beside it, seven columns were squeezed to a letter each (2026-12-21). */}
      {sel ? (
        <SlotSheet
          open={Boolean(open)}
          onClose={() => setPicked(null)}
          title={sel.title}
          tag={
            <span className={chip} data-tone={stOf(sel)[1]}>
              {stOf(sel)[0]}
            </span>
          }
          head={
            <>
              {platformsOf(sel).map((p) => (hasLogo(p) ? <PlatformMark key={p} platform={p} size={16} /> : null))}
              <b className={hasLogo(sel.where.platform) ? "sr-only" : undefined}>{chanName(sel)}</b>
              {sel.where.handle ? <span className="font-semibold">{sel.where.handle}</span> : null}
              <span className="text-muted-foreground tabular-nums">
                {label(dayOf(sel), { weekday: "short", day: "numeric", month: "short" })}{sel.day ? (sel.about ? `, about ${zone.time(sel.at)}` : "") : ` ${zone.time(sel.at)}`}
              </span>
            </>
          }
          footer={
            <>
              {movable(sel) && !sel.day ? (
                <button type="button" className={buttonVariants({ variant: "outline" })} onClick={() => setMoving(sel.id)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="18" height="18" x="3" y="4" rx="2" />
                    <path d="M16 2v4" />
                    <path d="M8 2v4" />
                    <path d="M3 10h18" />
                  </svg>
                  Move
                </button>
              ) : null}
              {sel.approvalId && (sel.status === "waiting_founder" || sel.status === "proposed") && !selCard ? (
                <Link href={`/app/inbox/${encodeURIComponent(sel.approvalId)}`} className={buttonVariants({ variant: "default" })}>
                  Review and approve
                </Link>
              ) : sel.url ? (
                <a href={sel.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "default" })}>
                  Open the post
                </a>
              ) : sel.status === "failed" && sel.approvalId && !selCard ? (
                // A post that did not go out stays on its day; its card offers Retry at the approved time.
                <Link href={`/app/inbox/${encodeURIComponent(sel.approvalId)}`} className={buttonVariants({ variant: "default" })}>
                  Retry
                </Link>
              ) : unposted(sel) ? (
                <Link href="/app/settings#settings-connected-accounts" className={buttonVariants({ variant: "default" })} data-testid="slot-connect">
                  Connect {chanName(sel)}
                </Link>
              ) : sel.status === "failed" && sel.note !== "missed" && !sel.approvalId ? (
                <Link href="/app/settings#settings-connected-accounts" className={buttonVariants({ variant: "default" })}>
                  Fix the account
                </Link>
              ) : null}
            </>
          }
        >
              {sel.note && !sel.ghost && !(unposted(sel) && sel.note === "post it yourself") ? <p className="text-xs leading-snug text-muted-foreground">{sel.note}</p> : null}
              {sel.day ? (
                <PlannedPost
                  key={sel.id}
                  slot={sel}
                  today={today}
                  hasTopics={data?.hasTopics ?? true}
                  days={daysAhead}
                  moving={moving === sel.id}
                  onMoving={(on) => setMoving(on ? sel.id : null)}
                  onMove={(day) => void movePlanned(sel, day)}
                  onIdea={(idea) => writeIdea(sel, idea)}
                />
              ) : null}
              {unposted(sel) ? (
                <p className="text-sm leading-normal text-muted-foreground" data-testid="slot-not-connected">
                  No {chanName(sel)} account connected: post it yourself at this time, or connect {chanName(sel)}.
                </p>
              ) : null}
              {selCard ? (
                <div>
                  <ApprovalCard card={selCard} sample={sampleCards} onDecide={onDecide} open />
                </div>
              ) : null}
              {moving === sel.id && !sel.day ? (
                <MoveForm slot={sel} timezone={data?.timezone ?? "UTC"} onCancel={() => setMoving(null)} onMove={(at) => (setMoving(null), void move(sel, at))} />
              ) : null}
        </SlotSheet>
      ) : null}
    </div>
  );
}

const loadSlotSheet = () => import("./SlotSheet");
const SlotSheet = dynamic(loadSlotSheet, { ssr: false });

/**
 * The week at a glance above its list of days: a dot for every post, in its state's colour, and a tap that goes to the
 * day. Beside a chat the seven columns do not fit, and a list alone never showed the shape of the week.
 */
function WeekStrip({ days, today, slots, dayOf }: { days: string[]; today: string; slots: Slot[]; dayOf: (s: Slot) => string }) {
  return (
    <div className="mb-3 grid grid-cols-7 gap-1 @min-[760px]/cal:hidden" role="group" aria-label="Days of this week" data-testid="calendar-strip">
      {days.map((key) => {
        const posts = slots.filter((s) => dayOf(s) === key);
        return (
          <button
            key={key}
            type="button"
            disabled={!posts.length}
            aria-label={`${label(key, { weekday: "long", day: "numeric", month: "long" })}, ${posts.length} ${posts.length === 1 ? "post" : "posts"}`}
            data-today={key === today || undefined}
            className="group/strip flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg border border-transparent py-2 text-muted-foreground outline-none transition-colors enabled:hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default data-[today]:border-border data-[today]:bg-card data-[today]:text-foreground data-[today]:shadow-xs"
            onClick={(e) => {
              const day = e.currentTarget.closest('[data-testid="v2-schedule"]')?.querySelector<HTMLElement>(`[data-day="${key}"]`);
              const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              day?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
              if (!calm) day?.animate([{ backgroundColor: "var(--accent-wash)" }, { backgroundColor: "transparent" }], { duration: 1100, easing: "ease-out" });
            }}
          >
            <span className="text-xs">{label(key, { weekday: "short" })}</span>
            <b className="text-base leading-6 font-semibold text-foreground tabular-nums group-disabled/strip:font-medium group-disabled/strip:text-subtle group-data-[today]/strip:text-primary-text">{label(key, { day: "numeric" })}</b>
            <span className="flex h-1.5 items-center gap-1" aria-hidden="true">
              {posts.slice(0, 4).map((s) => (
                <span key={s.id} className="size-1.5 animate-rise rounded-full bg-input data-[planned]:border data-[planned]:border-subtle data-[planned]:bg-transparent data-[tone=accent]:bg-primary data-[tone=danger]:bg-destructive data-[tone=none]:bg-muted-foreground data-[tone=ok]:bg-success data-[tone=warn]:bg-warning" data-planned={s.day && !s.writing ? "" : undefined} data-tone={stOf(s)[1] ?? "none"} />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A post that did not go out: an alert mark next to its status, so it stands out on the week. */
function FailedMark() {
  return (
    <svg className="size-3.5 flex-none text-destructive" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Did not go out">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </svg>
  );
}

/** A post nobody wrote yet, in the drawer: when it is written, and the two things a founder changes about it. */
function PlannedPost({ slot, today, hasTopics, days, moving, onMoving, onMove, onIdea }: { slot: Slot; today: string; hasTopics: boolean; days: string[]; moving: boolean; onMoving: (on: boolean) => void; onMove: (day: string) => void; onIdea: (idea: string) => Promise<boolean> }) {
  const [idea, setIdea] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const note = slot.writing
    ? "Ferreto is writing it now. It joins your drafts in a few minutes."
    : slot.bare
      ? hasTopics
        ? "Write your own idea, or add some to your Library. New ones come every Sunday."
        : "Posts are written from your 3 topics. Set them, or write an idea for this one."
      : `Ferreto writes it ${slot.day === today ? "within the hour" : "that morning"}. You approve it before it goes out.`;
  if (idea !== null) {
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          if (await onIdea(idea.trim())) setIdea(null);
          setSaving(false);
        }}
      >
        <label className={cn(fieldLabel, "mb-0")} htmlFor="planned-idea">
          What the post says
        </label>
        <Textarea id="planned-idea" autoFocus rows={3} maxLength={300} value={idea} placeholder="One thing your reader can use." onChange={(e) => setIdea(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={() => setIdea(null)}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || idea.trim().length < 3}>
            {saving ? "Saving…" : "Save idea"}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <>
      <p className="text-sm leading-normal text-muted-foreground" data-testid="planned-note">
        {note}
      </p>
      {moving ? (
        <div className="flex flex-col gap-2" role="group" aria-labelledby="planned-days">
          <span id="planned-days" className={cn(fieldLabel, "mb-0")}>
            Move to
          </span>
          <div className="grid grid-cols-4 gap-1.5">
            {days.map((d) => (
              <Button key={d} type="button" variant="outline" size="sm" className="tabular-nums" disabled={d === slot.day} onClick={() => onMove(d)}>
                {label(d, { weekday: "short", day: "numeric" })}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">A post already there takes this one&apos;s day.</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => onMoving(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : slot.writing ? null : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={slot.bare ? "default" : "outline"} onClick={() => setIdea(slot.bare ? "" : slot.title)}>
            {slot.bare ? "Write an idea" : "Edit idea"}
          </Button>
          <Button type="button" variant="outline" onClick={() => onMoving(true)}>
            Move
          </Button>
          {slot.bare ? (
            <Button asChild variant="ghost">
              <Link href={hasTopics ? "/app/library" : "/app/business?d=post_plan"}>{hasTopics ? "Open Library" : "Set topics"}</Link>
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
}

/** Move to an exact day and time, in the founder's zone. */
function MoveForm({ slot, timezone, onMove, onCancel }: { slot: Slot; timezone: string; onMove: (at: string) => void; onCancel: () => void }) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(slot.at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const [value, setValue] = useState(`${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`);
  function submit() {
    // The wall time in the founder's zone → an instant: shift by the zone's offset at that moment.
    const guess = Date.parse(`${value}:00Z`);
    const offset = Date.parse(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" })) - Date.parse(new Date(guess).toLocaleString("en-US", { timeZone: timezone }));
    onMove(new Date(guess + offset).toISOString());
  }
  return (
    <div className="flex flex-col gap-2 [&_label]:m-0">
      <label className={fieldLabel} htmlFor="move-at">
        New time ({timezone})
      </label>
      <input id="move-at" className={inputClassName} type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="flex min-w-0 flex-wrap items-center gap-2 justify-end">
        <button type="button" className={buttonVariants({ variant: "ghost" })} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={buttonVariants({ variant: "default" })} onClick={submit}>
          Save the time
        </button>
      </div>
    </div>
  );
}

/** The zone this browser shows times in; the calendar names its own zone only when they differ. */
function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "";
  }
}
