"use client";

import { useEffect, useState } from "react";

import { api } from "@/components/clipping/api";
import { fillChat } from "@/components/dashboard/TodayBlock";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { BEST_HOURS, type Range } from "@/lib/screens/analytics";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import { PageHeader } from "./PageHeader";
import { hasLogo, PlatformMark } from "./platform-logos";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, meter, segment, surface, surfaceHead } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

const RANGES: { id: Range; label: string; title: string; compare: string }[] = [
  { id: 7, label: "Week", title: "This week", compare: "compared with the same days last week" },
  { id: 30, label: "Month", title: "This month", compare: "compared with the 30 days before" },
  { id: 90, label: "90 days", title: "Last 90 days", compare: "compared with the 90 days before" },
];

const n = new Intl.NumberFormat("en-US");
const dayName = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const dayShort = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const postDay = (iso: string | undefined) => (iso ? new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(new Date(iso)) : null);
const unquote = (t: string) => t.replace(/^[“"]|[”"]$/g, "");
/** "Mon 23 – Sun 29 Nov": the range as Calendar writes a week. */
function rangeText(first: string, last: string): string {
  const a = new Date(`${first}T12:00:00Z`);
  const b = new Date(`${last}T12:00:00Z`);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const left = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", ...(sameMonth ? {} : { month: "short" }), timeZone: "UTC" }).format(a);
  const right = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(b);
  return `${left} – ${right}`;
}

// The funnel from a thread to a customer went with the Sales scan (2026-12-18): nothing fills those rows now.

type Point = { day: string; value: number | null; future: boolean };

/** Views per day as thin bars from one baseline; a day with no reading is a dashed stub, a day still to come is blank. */
function DayBars({ points, platformLabel }: { points: Point[]; platformLabel: string }) {
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  const best = points.reduce<Point | null>((b, p) => ((p.value ?? -1) > (b?.value ?? -1) ? p : b), null);
  const dense = points.length > 14;
  return (
    <div className="group/bars mt-2" data-dense={dense ? "" : undefined} role="img" aria-label={`Views per day on ${platformLabel}: ${points.filter((p) => !p.future).map((p) => `${dayName(p.day)} ${dayShort(p.day)} ${p.value === null ? "no data" : n.format(p.value)}`).join(", ")}`}>
      <div className="grid h-[168px] auto-cols-[minmax(0,1fr)] grid-flow-col items-end gap-2.5 border-b border-input pt-5 group-data-[dense]/bars:gap-[3px]">
        {points.map((p) => {
          const tip = p.future ? `${dayName(p.day)} ${dayShort(p.day)}: still to come` : `${dayName(p.day)} ${dayShort(p.day)}: ${p.value === null ? "no reading" : `${n.format(p.value)} views`}`;
          return (
            <span key={p.day} className="group/col relative flex h-full min-w-0 flex-col items-center justify-end" title={tip} data-state={p.future ? "future" : p.value === null ? "missing" : p === best && p.value ? "best" : undefined}>
              {!dense && p === best && p.value ? <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-foreground tabular-nums">{n.format(p.value)}</span> : null}
              <span className="block min-h-0 w-[min(100%,36px)] rounded-t bg-[color-mix(in_srgb,var(--accent)_55%,var(--panel))] group-hover/col:bg-[var(--accent-hover)] group-data-[state=best]/col:bg-primary group-data-[state=missing]/col:h-[3px] group-data-[state=missing]/col:rounded-none group-data-[state=missing]/col:border-t-2 group-data-[state=missing]/col:border-dashed group-data-[state=missing]/col:border-input group-data-[state=missing]/col:bg-transparent group-data-[state=future]/col:h-0" style={{ height: p.value ? `${Math.max(2, Math.round((p.value / max) * 100))}%` : undefined }} />
            </span>
          );
        })}
      </div>
      <div className="mt-1.5 grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-2.5 text-center text-xs text-subtle group-data-[dense]/bars:gap-[3px] group-data-[dense]/bars:whitespace-nowrap" aria-hidden="true">
        {points.map((p, i) => (
          <span key={p.day}>{dense ? (i === 0 || i === points.length - 1 || i % 7 === 0 ? dayShort(p.day) : "") : dayName(p.day)}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * Analytics (Analytics.dc.html): the week against the same days of the last, views per day, the best times to post,
 * what worked and the competitors' outliers. Numbers come from the connected accounts (`/screens/analytics`), the goal
 * from the feed, the replies from Sales and the outliers from Research; a block without data says so instead of
 * drawing zeros. The week is Monday to Sunday in the founder's zone, as Calendar draws it.
 */
export function AnalyticsView({ platform: only }: { platform?: string } = {}) {
  const [range, setRange] = useState<Range>(7);
  const [state] = useScreen("analytics", { range: String(range) });
  const [dash] = useScreen("dashboard");
  const [research] = useScreen("research");
  const { focusChat } = useShellState();
  const data = state.status === "ready" ? state.data : null;
  const meta = RANGES.find((r) => r.id === range)!;

  const kpi = (key: string) => data?.kpis.find((k) => k.key === key) ?? null;
  const days = data?.daily ?? [];
  // The chart draws one platform (X first): views from two networks are not one series.
  // On a channel agent's Numbers tab the channel is given; on the Analytics screen it is whichever has data.
  const platform = (only as keyof typeof PLATFORM_LABEL | undefined)
    ?? (days.some((d) => typeof d.values.x === "number") ? "x" : (Object.keys(days.find((d) => Object.keys(d.values).length)?.values ?? {})[0] as keyof typeof PLATFORM_LABEL | undefined));
  // Review Focus 5: a channel that has never posted has no series at all, and an empty chart reads as a bug.
  const noNumbers = Boolean(only) && !days.some((d) => typeof d.values[only as keyof typeof d.values] === "number");
  // The week's later days are in `daily` (Monday to Sunday, the founder's zone) with nothing measured yet: blank, not
  // "no data". `en-CA` writes the browser's local date as YYYY-MM-DD.
  const localToday = new Date().toLocaleDateString("en-CA");
  const points: Point[] = days.map((d) => ({ day: d.day, value: platform ? (d.values[platform] ?? null) : null, future: d.day > localToday && !Object.keys(d.values).length }));
  const best = points.reduce<Point | null>((b, p) => ((p.value ?? -1) > (b?.value ?? -1) ? p : b), null);
  const impressions = kpi("impressions");
  const goal = dash.status === "ready" ? (dash.data as { week: { goal: string | null; deliverables: { done: number; total: number } } }).week : null;
  const posts = data?.posts ?? [];
  const outliers =
    research.status === "ready"
      ? (research.data as { insights: { id: string; type: string; scope: string; platform: string; text: string; evidence: string; sources: string[]; video?: { outlier: number | null } }[] }).insights.filter((i) => i.scope === "competitors").slice(0, 3)
      : [];
  const measuredPosts = kpi("posts_measured");
  // Every post that went out, measured or not, so it agrees with the views next to it (it read 0 beside 49 views).
  const published = data ? (data.published ?? measuredPosts?.value ?? null) : null;
  const unmeasured = published !== null && measuredPosts?.value != null ? published - measuredPosts.value : 0;
  const goalPct = goal && goal.deliverables.total ? Math.round((goal.deliverables.done / goal.deliverables.total) * 100) : 0;

  const Frame = only ? "div" : "main";
  if (noNumbers) {
    return (
      <div className="@container/uip mx-auto box-border flex w-full min-w-0 flex-col gap-4 px-6 pt-6 pb-12 max-sm:px-4 max-sm:pt-4 max-sm:pb-10 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text max-w-[1180px]" data-testid="v2-analytics">
        <PageHeader title="Numbers" level="h2" status={`No numbers for ${PLATFORM_LABEL[platform as keyof typeof PLATFORM_LABEL] ?? only} yet.`} />
        <div className="mb-[26px] flex flex-col gap-1.5 rounded-lg border bg-card p-2">
          <div className="overflow-hidden rounded-[10px] border bg-card">
            <div className="flex min-h-[46px] w-full items-center gap-2.5 border-0 bg-transparent py-1.5 pr-2 pl-2.5 text-left" style={{ color: "var(--muted)" }} data-testid="analytics-empty">
              Numbers appear here after the first post goes out on this channel.
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Frame className="@container/uip mx-auto box-border flex w-full min-w-0 flex-col gap-4 px-6 pt-6 pb-12 max-sm:px-4 max-sm:pt-4 max-sm:pb-10 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text max-w-[1180px]" data-testid="v2-analytics">
      <PageHeader
        title={meta.title}
        status={`${days.length ? `${rangeText(days[0]!.day, days[days.length - 1]!.day)} · ` : ""}${meta.compare}`}
        actions={
          <div className={segment} role="tablist" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r.id} type="button" role="tab" aria-selected={range === r.id} onClick={() => setRange(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-4 gap-3 @max-[760px]/uip:grid-cols-2" role="region" aria-label="Totals">
        <div className={cn(surface, "flex flex-col gap-1.5 [&>[role=meter]]:mt-auto [&>[role=meter]]:h-1")}>
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{goal?.goal ? `Goal: ${goal.goal}` : "Goal this week"}</span>
          <span className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em] text-foreground tabular-nums">
            {goal?.deliverables.done ?? "–"} <span className="text-[15.5px] font-medium text-subtle">/ {goal?.deliverables.total ?? "–"}</span>
          </span>
          <span className={meter} role="meter" aria-label="Goal done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={goalPct}>
            <span style={{ width: `${goalPct}%` }} />
          </span>
        </div>
        <div className={cn(surface, "flex flex-col gap-1.5 [&>[role=meter]]:mt-auto [&>[role=meter]]:h-1")}>
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{platform ? `Views on ${PLATFORM_LABEL[platform]}` : "Views"}</span>
          <span className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em] text-foreground tabular-nums">{impressions?.value != null ? n.format(impressions.value) : "–"}</span>
          {impressions?.change != null ? (
            <span className="text-xs text-muted-foreground data-[tone=ok]:font-medium data-[tone=ok]:text-success tabular-nums" data-tone={impressions.change >= 0 ? "ok" : undefined}>
              {impressions.change >= 0 ? "+" : "−"}
              {Math.abs(Math.round(impressions.change))}% {range === 7 ? "vs the same days last week" : "vs the period before"}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground data-[tone=ok]:font-medium data-[tone=ok]:text-success">Nothing to compare yet</span>
          )}
        </div>
        <div className={cn(surface, "flex flex-col gap-1.5 [&>[role=meter]]:mt-auto [&>[role=meter]]:h-1")}>
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Posts published</span>
          <span className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em] text-foreground tabular-nums">{published ?? "–"}</span>
          <span className="text-xs text-muted-foreground data-[tone=ok]:font-medium data-[tone=ok]:text-success">{unmeasured > 0 ? `${unmeasured} still waiting for numbers` : published ? "All measured" : " "}</span>
        </div>
      </div>

      {!only && data?.review ? (
        <section className={surface} aria-labelledby="review-title" data-testid="weekly-review">
          <div className={surfaceHead}>
            <h2 id="review-title">Last week</h2>
            <span className="text-xs leading-snug text-muted-foreground">{rangeText(data.review.from, data.review.to)}</span>
          </div>
          <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm leading-normal">
            {data.review.lines.map((l, i) => (
              <div key={i} className="contents">
                <dt className="text-muted-foreground">{l.label}</dt>
                <dd className="m-0 text-foreground [overflow-wrap:anywhere]">{l.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[760px]/uip:grid-cols-1">
        <section className={surface} aria-labelledby="views-title">
          <div className={surfaceHead}>
            <h2 id="views-title">Views per day</h2>
            <span className="text-xs leading-snug text-muted-foreground">{platform ? `${PLATFORM_LABEL[platform]} · all posts` : "No account reports yet"}</span>
          </div>
          {platform ? (
            <DayBars points={points} platformLabel={PLATFORM_LABEL[platform]} />
          ) : (
            <p className="text-sm leading-normal text-muted-foreground m-0">No views yet.</p>
          )}
          {best?.value && posts[0] ? (
            <p className="text-sm leading-normal text-muted-foreground m-0" style={{ marginTop: "var(--sp-3)" }}>
              {dayName(best.day)} was the best day of the {range === 7 ? "week" : "range"}. Top post: “{unquote(posts[0].title)}”
              {posts[0].impressions != null ? `, ${n.format(posts[0].impressions)} views` : ""}.
            </p>
          ) : null}
        </section>
        <section className={surface} aria-labelledby="times-title">
          <div className={surfaceHead}>
            <h2 id="times-title">Best times to post</h2>
          </div>
          {data?.bestTimes ? (
            <>
              <div className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] gap-[3px] text-xs text-subtle" role="img" aria-label="Best posting times by day and hour. Darker means more views per post than your median.">
                <span />
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                  <span key={d} className="text-center">
                    {d.slice(0, 1)}
                  </span>
                ))}
                {BEST_HOURS.map((h, row) => (
                  <span key={h} style={{ display: "contents" }}>
                    <span className="self-center tabular-nums">{String(h).padStart(2, "0")}:00</span>
                    {data.bestTimes![row]!.map((level, col) => (
                      <span key={col} className="block h-[22px] rounded-[3px] bg-muted data-[level='1']:bg-[color-mix(in_srgb,var(--accent)_22%,var(--panel))] data-[level='2']:bg-[color-mix(in_srgb,var(--accent)_52%,var(--panel))] data-[level='3']:bg-primary" data-level={level} title={`${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][col]} ${String(h).padStart(2, "0")}:00: ${["no post", "below your median", "about your median", "well above your median"][level]}`} />
                    ))}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-1 [&>span]:h-2.5 [&>span]:w-3.5 text-xs leading-snug text-muted-foreground" aria-hidden="true">
                Fewer views
                {[1, 2, 3].map((l) => (
                  <span key={l} className="block h-[22px] rounded-[3px] bg-muted data-[level='1']:bg-[color-mix(in_srgb,var(--accent)_22%,var(--panel))] data-[level='2']:bg-[color-mix(in_srgb,var(--accent)_52%,var(--panel))] data-[level='3']:bg-primary" data-level={l} />
                ))}
                More
              </div>
            </>
          ) : (
            <p className="text-sm leading-normal text-muted-foreground m-0">Not enough posts yet.</p>
          )}
        </section>
      </div>

      <div className="grid grid-cols-2 gap-4 @max-[760px]/uip:grid-cols-1">
        <section className={surface} aria-labelledby="worked-title">
          <div className={surfaceHead}>
            <h2 id="worked-title">What worked</h2>
          </div>
          {posts.length === 0 ? <p className="text-sm leading-normal text-muted-foreground m-0">No posts yet.</p> : null}
          <ul className="m-0 list-none p-0">
            {posts.slice(0, 3).map((p) => {
              const worse = p.vsMedian !== null && p.vsMedian < 1;
              return (
                <li key={p.id} className="flex items-center gap-3 border-t py-2.5 first:border-t-0 first:pt-0 @max-[560px]/uip:flex-wrap">
                  <span className={cn(chip, "tabular-nums")} data-tone={worse ? undefined : "ok"}>
                    {p.vsMedian !== null ? `${p.vsMedian}×` : "–"}
                  </span>
                  <span className="flex min-w-0 flex-auto flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground no-underline [overflow-wrap:anywhere] [a&]:hover:underline">{unquote(p.title)}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{[PLATFORM_LABEL[p.platform], postDay(p.publishedAt), p.impressions != null ? `${n.format(p.impressions)} views` : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  <button
                    type="button"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                    onClick={() => {
                      focusChat();
                      fillChat(worse ? `Why did "${p.title}" do worse than usual?` : `Plan more posts like "${p.title}".`);
                    }}
                  >
                    {worse ? "Ask why" : "Plan more like this"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className={surface} aria-labelledby="outliers-title">
          <div className={surfaceHead}>
            <h2 id="outliers-title">Competitors&apos; outliers</h2>
          </div>
          {outliers.length === 0 ? <p className="text-sm leading-normal text-muted-foreground m-0">None yet.</p> : null}
          <ul className="m-0 list-none p-0">
            {outliers.map((o) => (
              <li key={o.id} className="flex items-center gap-3 border-t py-2.5 first:border-t-0 first:pt-0 @max-[560px]/uip:flex-wrap">
                <span className={cn(chip, "tabular-nums")}>{o.video?.outlier ? `${o.video.outlier}×` : o.type}</span>
                <span className="flex min-w-0 flex-auto flex-col gap-0.5">
                  <a href={o.sources[0]} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-foreground no-underline [overflow-wrap:anywhere] [a&]:hover:underline">
                    {o.text}
                  </a>
                  <span className="text-xs leading-snug text-muted-foreground">{o.evidence}</span>
                </span>
                <button
                  type="button"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  onClick={() => {
                    focusChat();
                    fillChat(`Write a post using this ${o.type}: ${o.text}`);
                  }}
                >
                  Use this {o.type === "idea" ? "idea" : o.type}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Frame>
  );
}
