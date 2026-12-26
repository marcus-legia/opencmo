"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";

import { api } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { cardSurfaceClassName } from "@/components/shadcn/card";
import { CompanyLogo } from "@/components/today/company-logo";
import { Flip } from "@/components/today/flip";
import { Count, useListMotion } from "@/components/today/motion";
import { priceLabel } from "@/lib/billing/credits";
import { moneyList } from "@/lib/outreach/numbers";
import { filterConversations, isBack, replyCounts, type Conversation } from "@/lib/outreach/replies";
import { ALL_PEOPLE, filterPeople, statusLine, type RadarView } from "@/lib/outreach/view";
import type { RadarWork } from "@/lib/outreach/work";
import { cn } from "@/lib/utils";

import { useWork } from "./useWork";
import { Radar } from "./WorkScene";
import { WorkStrip } from "./WorkStrip";

/** Ready emails shown before the button that opens them all. */
const SHOWN = 4;

const EMAIL = "/app/agents/email";
const personHref = (id: string) => `${EMAIL}?person=${encodeURIComponent(id)}`;
const replyHref = (id: string) => `${EMAIL}/replies?person=${encodeURIComponent(id)}`;

/** The Email agent's mark: the one place the app uses the landing page's orange as a surface. */
export function EmailMark({ size = 40 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Icon name="mail" size={Math.round(size * 0.5)} />
    </span>
  );
}

/**
 * The radar as the Email agent holds it, for the Feed: read when the page opens and again whenever `version` moves (a
 * job finished, the founder pressed Refresh). `failed`: the Feed keeps its own plain rows instead.
 */
export function useEmailToday(version: unknown): { view: RadarView | null; work: RadarWork | null; failed: boolean } {
  const [state, setState] = useState<{ view: RadarView | null; failed: boolean }>({ view: null, failed: false });
  const read = useCallback(
    () =>
      api<RadarView>("/outreach").then(
        (view) => setState({ view, failed: false }),
        () => setState((was) => ({ view: was.view, failed: was.view === null })),
      ),
    [],
  );
  useEffect(() => {
    void read();
  }, [read, version]);
  // While it reads the website, searches or writes, the card fills in front of the founder.
  const live = state.view !== null && (state.view.reading || state.view.drafting || state.view.settings.status === "running");
  useEffect(() => {
    if (!live) return;
    // `useWork` reads again the moment something lands; this is for a job that never says so.
    const timer = setInterval(() => void read(), 30_000);
    return () => clearInterval(timer);
  }, [live, read]);
  const work = useWork(live, () => void read());
  return { ...state, work };
}

const when = (iso: string | null, now: Date): string => {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes < 1 ? "just now" : `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/**
 * The first thing on the Feed (owner, 2026-12-26: the main work stands out): who wrote back, in their own words, then
 * the emails that are ready, each with the reason Ferreto chose that business. Everything here is a link into the Email
 * agent; nothing is sent from the Feed.
 */
export function EmailToday({ view, work, settingUp = false, demo = false }: { view: RadarView | null; work: RadarWork | null; settingUp?: boolean; demo?: boolean }) {
  const now = useMemo(() => new Date(), [view]);
  const listRef = useListMotion<HTMLUListElement>({ glow: true });
  if (!view) {
    return (
      <section className={cn(cardSurfaceClassName, "mb-8 overflow-hidden")} aria-busy="true" aria-label="Email" data-testid="feed-email">
        <div className="flex items-center gap-3 px-5 pt-5 pb-4 max-sm:px-4 max-sm:pt-4">
          <EmailMark />
          <div>
            <h2 className="m-0 text-lg leading-snug font-semibold tracking-tight">Email</h2>
            <p className="m-0 text-sm text-muted-foreground">Reading what came in…</p>
          </div>
        </div>
        <div aria-hidden="true">
          {[58, 71, 49, 64].map((width) => (
            <div key={width} className="flex h-[60px] animate-pulse items-center gap-3 border-t px-5 motion-reduce:animate-none max-sm:px-4">
              <span className="size-8 shrink-0 rounded-md bg-muted" />
              <span className="flex flex-auto flex-col gap-2">
                <span className="h-2.5 w-1/4 rounded-full bg-muted" />
                <span className="h-2.5 rounded-full bg-muted" style={{ width: `${width}%` }} />
              </span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const counts = replyCounts(view.conversations, now);
  const replies = filterConversations(view.conversations, "replies", now).map((r) => r.c);
  const ready = filterPeople(view.people, ALL_PEOPLE).map((r) => r.person).filter((p) => p.state === "waiting" && p.draft !== null);
  const top = replies[0] ?? null;
  const month = view.numbers["30"].total;
  const all = view.numbers.all.total;
  const looking = view.settings.status === "running" || view.settings.status === "idle";
  const searching = view.settings.enabled && (view.reading || (looking && view.zones.some((z) => z.enabled)));

  return (
    <section className={cn(cardSurfaceClassName, "mb-8 overflow-hidden")} aria-label="Email" data-testid="feed-email">
      <div className="flex items-center gap-3 px-5 pt-5 pb-4 max-sm:px-4 max-sm:pt-4">
        <EmailMark />
        <div className="min-w-0 flex-auto">
          <h2 className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-lg leading-snug font-semibold tracking-tight">
            Email
            {counts.replies > 0 ? (
              <Badge className="bg-brand-wash text-brand-text" data-testid="feed-email-count">
                <Count value={counts.replies} /> to answer
              </Badge>
            ) : null}
          </h2>
          <p className="m-0 text-sm text-muted-foreground">{work?.searching && !work.writing ? "Working now." : settingUp && !work && view.zones.length === 0 ? "Starts as soon as your business is set up." : statusLine(view, demo)}</p>
        </div>
        <Button asChild variant="ghost" size="sm" className="max-sm:hidden">
          <Link href={EMAIL} data-testid="feed-agent-email">
            Open <Icon name="chevron-right" size={14} />
          </Link>
        </Button>
      </div>

      <WorkStrip work={work} zones={view.zones.filter((z) => z.enabled).map((z) => z.who)} className="border-t" />

      {top ? <Reply key={top.id} c={top} back={isBack(top, now)} more={replies.length - 1} now={now} /> : null}

      {ready.length > 0 ? (
        <div className="border-t">
          <ul ref={listRef} className="relative m-0 flex list-none flex-col p-0" data-testid="feed-email-ready">
            {ready.slice(0, SHOWN).map((p) => (
              <li key={p.id} data-motion={p.id} className="border-b bg-card last:border-b-0">
                <Link
                  href={personHref(p.id)}
                  className="group flex min-h-[60px] items-center gap-3 px-5 py-2.5 text-foreground no-underline transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] max-sm:px-4"
                >
                  <CompanyLogo name={p.name || p.site} site={p.site} size={32} />
                  <span className="flex min-w-0 flex-auto flex-col">
                    <span className="truncate text-sm font-semibold">{p.name || p.site}</span>
                    <span className="text-[13px] leading-snug text-muted-foreground sm:truncate">{p.why ?? p.about ?? p.draft?.subject}</span>
                  </span>
                  <span className="text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true">
                    <Icon name="chevron-right" size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-muted/40 px-5 py-3 max-sm:px-4">
            <Button asChild variant={top || settingUp ? "outline" : "brand"} className="max-sm:h-11 max-sm:w-full">
              <Link href={EMAIL} data-testid="feed-email-open">
                {ready.length === 1 ? "Read the email that is ready" : `Read the ${ready.length} emails that are ready`}
              </Link>
            </Button>
            {counts.follow_ups > 0 ? (
              <Link href={`${EMAIL}/replies?tab=follow_ups`} className="text-sm font-medium max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                {counts.follow_ups} {counts.follow_ups === 1 ? "follow-up is" : "follow-ups are"} due
              </Link>
            ) : null}
          </div>
        </div>
      ) : counts.follow_ups > 0 ? (
        <div className="border-t bg-muted/40 px-5 py-3 max-sm:px-4">
          <Button asChild variant={top ? "outline" : "brand"}>
            <Link href={`${EMAIL}/replies?tab=follow_ups`}>
              Review {counts.follow_ups} {counts.follow_ups === 1 ? "follow-up" : "follow-ups"}
            </Link>
          </Button>
        </div>
      ) : top || work ? null : searching ? (
        <Searching view={view} />
      ) : null}

      {month.sent > 0 ? (
        <dl className="m-0 grid grid-cols-3 border-t text-center" data-testid="feed-email-numbers">
          {(
            [
              ["Sent", month.sent],
              ["Wrote back", month.replied],
              ["Won", month.won],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-center gap-1.5 border-l px-2 py-3 first:border-l-0">
              <dd className="m-0 text-base font-semibold tabular-nums">
                <Count value={value} />
              </dd>
              <dt className="text-[13px] text-muted-foreground">
                {label}
                <span className="sr-only"> in the last 30 days</span>
              </dt>
            </div>
          ))}
        </dl>
      ) : null}
      {all.earned.length > 0 ? (
        <Link
          href={`${EMAIL}/numbers`}
          className="flex min-h-11 flex-wrap items-center justify-center gap-x-1.5 border-t bg-primary-wash px-5 py-2.5 text-center text-sm text-foreground no-underline hover:text-foreground hover:underline max-sm:px-4"
          data-testid="feed-email-earned"
        >
          <span>
            Customers you won with Ferreto so far: <strong className="font-semibold tabular-nums">{moneyList(all.earned)}</strong>
          </span>
          <span className="text-muted-foreground tabular-nums">for {all.spent > 0 ? priceLabel(all.spent) : "no credits"}</span>
        </Link>
      ) : null}
    </section>
  );
}

/** The one thing worth stopping for: someone answered. Their words, large, and one button. */
function Reply({ c, back, more, now }: { c: Conversation; back: boolean; more: number; now: Date }) {
  const first = useFirstSight(back || !c.reply ? null : `${c.id}:${c.reply.receivedAt}`);
  const business = c.name || c.site;
  const who = c.personName ? `${c.personName}, ${business}` : business;
  return (
    <Flip
      on={first}
      className="border-t"
      back={
        <span className="flex size-full items-center justify-center gap-3 bg-brand text-lg font-semibold text-brand-foreground">
          <Icon name="mail" size={24} /> You have a reply
        </span>
      }
    >
      <div className="bg-brand-wash px-5 py-5 max-sm:px-4" data-testid="feed-email-reply">
        <div className="flex items-center gap-3">
          <CompanyLogo name={business} site={c.site} size={32} />
          <p className="m-0 min-w-0 flex-auto text-sm">
            <span className="font-semibold">{back ? `Time to write to ${who} again` : `${who} wrote back`}</span>
            <span className="block text-[13px] text-muted-foreground">{back ? "They said not now. This is the day you picked." : when(c.reply?.receivedAt ?? null, now)}</span>
          </p>
        </div>
        {c.reply?.body ? <blockquote className="m-0 mt-3 line-clamp-3 text-lg leading-relaxed text-pretty">“{c.reply.body.trim()}”</blockquote> : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button asChild variant="brand" className="px-5 max-sm:h-11">
            <Link href={replyHref(c.id)}>{back ? "Write to them" : "Answer"}</Link>
          </Button>
          {!back && c.reply?.draft ? <span className="text-sm text-muted-foreground">Ferreto drafted one for you to check.</span> : null}
          {more > 0 ? (
            <Link href={`${EMAIL}/replies`} className="text-sm font-medium max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
              {more} more to answer
            </Link>
          ) : null}
        </div>
      </div>
    </Flip>
  );
}

const SEEN_KEY = "ferreto:replies-seen";

/** True once per browser for each reply, so the card turns over for a new one and never again for the same. */
function useFirstSight(id: string | null): boolean {
  const [first, setFirst] = useState(false);
  // Before paint, so the face never shows for a moment and then turns away.
  useLayoutEffect(() => {
    if (!id) return;
    try {
      const seen = (localStorage.getItem(SEEN_KEY) ?? "").split("\n");
      if (seen.includes(id)) return;
      localStorage.setItem(SEEN_KEY, [id, ...seen].slice(0, 50).join("\n"));
      setFirst(true);
    } catch {
      // Storage is off: the reply is simply there.
    }
  }, [id]);
  return first;
}

/** A new account's first minutes: what Ferreto is looking for, while it looks. */
function Searching({ view }: { view: RadarView }) {
  const zones = view.zones.filter((z) => z.enabled).slice(0, 4);
  return (
    <div className="flex items-center gap-6 border-t bg-muted/40 px-5 py-6 max-sm:flex-col max-sm:items-start max-sm:gap-4 max-sm:px-4" data-testid="feed-email-searching">
      <span className="shrink-0" aria-hidden="true">
        <Radar size={80} />
      </span>
      <div className="min-w-0">
        <p className="m-0 text-base font-semibold">
          {view.reading
            ? "Working out who buys from you"
            : view.settings.status === "idle"
              ? "Your first search starts soon"
              : view.conversations.length > 0
                ? "Looking for more businesses"
                : "Looking for your first businesses"}
        </p>
        <p className="m-0 mt-0.5 max-w-[52ch] text-sm text-muted-foreground">Each one lands here with the reason it fits and an email you can read, change and send.</p>
        {zones.length > 0 ? (
          <ul className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0" aria-label="Who Ferreto is looking for">
            {zones.map((z) => (
              <li key={z.id}>
                <Badge variant="outline" className="bg-card text-muted-foreground">
                  {z.who}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
