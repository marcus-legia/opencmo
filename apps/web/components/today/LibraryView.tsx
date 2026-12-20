"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import type { LibraryCounts } from "@/app/api/v1/library/counts/route";
import { api } from "@/components/clipping/api";
import { bare } from "@/lib/cmo/quote";
import { fillChat } from "@/components/dashboard/TodayBlock";
import { useScreen } from "@/components/screens/useScreen";
import { useShellState } from "@/components/shell-v2/ShellState";
import { PLATFORM_LABEL, SALES_PLATFORMS, type SalesPlatform } from "@/lib/cmo/social/conversations";
import type { LibraryEntry } from "@/lib/cmo/library";
import type { LibraryThemeView } from "@/lib/screens/library";
import { PageHeader } from "./PageHeader";
import { hasLogo, PlatformMark } from "./platform-logos";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, empty, emptyTitle, surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Where a quote was said, as the founder would name it: "r/freelance", "Hacker News", "Facebook groups · SaaS Founders". */
export function whereSaid(entry: Pick<LibraryEntry, "platform" | "community">): string {
  const community = entry.community.trim();
  if (entry.platform === "reddit") return community ? (/^r\//i.test(community) ? community : `r/${community}`) : "Reddit";
  if (!community || community === PLATFORM_LABEL[entry.platform]) return PLATFORM_LABEL[entry.platform];
  return `${PLATFORM_LABEL[entry.platform]} · ${community}`;
}

/** What the chat box gets: the founder reads it, can change it, and sends it. */
export const themePrompt = (theme: string) => `Write a post from what people said about "${theme}" in my Library.`;

/** The Library's counts for the left panel and the filter; null until read (or when the read fails: nothing is shown). */
export function useLibraryCounts(): LibraryCounts | null {
  const [counts, setCounts] = useState<LibraryCounts | null>(null);
  const { workVersion } = useShellState();
  useEffect(() => {
    let alive = true;
    api<LibraryCounts>("/library/counts")
      .then((next) => alive && setCounts(next))
      .catch(() => {
        // The counts are a hint; without them the link and the filter show no number.
      });
    return () => {
      alive = false;
    };
  }, [workVersion]);
  return counts;
}

function ThemeCard({ theme, onWrite }: { theme: LibraryThemeView; onWrite: (name: string) => void }) {
  // Two or three quotes, one per conversation, pain first: the words people used, never a title.
  const quotes = theme.entries.flatMap((entry) => {
    const quote = entry.quotes.find((q) => q.kind === "pain") ?? entry.quotes[0];
    return quote ? [{ id: entry.opportunityId, text: quote.text, where: whereSaid(entry), platform: entry.platform }] : [];
  });
  return (
    <section className={cn(surface, "flex flex-col gap-3")} data-testid="library-theme" aria-labelledby={`theme-${theme.id}`}>
      <div className="flex flex-wrap items-baseline gap-2 [&>h2]:m-0 [&>h2]:min-w-0 [&>h2]:flex-auto [&>h2]:text-[15.5px] [&>h2]:leading-[1.35] [&>h2]:font-semibold">
        <h2 id={`theme-${theme.id}`}>{theme.name}</h2>
        <span className="text-xs leading-snug text-muted-foreground tabular-nums">{plural(theme.count, "conversation", "conversations")}</span>
        {theme.thisWeek > 0 ? (
          <span className={cn(chip, "tabular-nums")} data-tone="ok">
            +{theme.thisWeek} this week
          </span>
        ) : (
          <span className="text-xs leading-snug text-muted-foreground/80">none new this week</span>
        )}
      </div>
      {quotes.length ? (
        <ul className="m-0 flex list-none flex-col gap-3 p-0 [&>li]:flex [&>li]:flex-col [&>li]:gap-1 [&>li]:border-l-2 [&>li]:border-input [&>li]:pl-3 [&_blockquote]:m-0 [&_blockquote]:text-sm [&_blockquote]:leading-normal [&_blockquote]:text-foreground [&_blockquote]:[overflow-wrap:anywhere]">
          {quotes.map((q) => (
            <li key={q.id} data-testid="library-quote">
              <blockquote>“{bare(q.text)}”</blockquote>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                {hasLogo(q.platform) ? <PlatformMark platform={q.platform} size={13} /> : null}
                {q.where}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {theme.entries[0] ? <p className="text-sm leading-normal text-muted-foreground m-0">Latest: {theme.entries[0].summary}</p> : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs leading-snug text-muted-foreground">{theme.usedInPosts > 0 ? `Used in ${plural(theme.usedInPosts, "post", "posts")}` : "Not used in a post yet"}</span>
        <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => onWrite(theme.name)}>
          Write a post from this
        </button>
      </div>
    </section>
  );
}

/**
 * The Library (wave 3, canvas board Library): what people said in the conversations Sales kept, grouped into themes,
 * most talked about first. Post writes from here; "Write a post from this" puts a request in the CMO chat's box, which
 * the founder reads and sends (nothing is written or charged before that).
 */
export function LibraryView() {
  const params = useSearchParams();
  const raw = params.get("source");
  const source = raw && (SALES_PLATFORMS as readonly string[]).includes(raw) ? (raw as SalesPlatform) : null;
  const [state] = useScreen("library", source ? { source } : {});
  const counts = useLibraryCounts();
  const { focusChat } = useShellState();
  const themes = state.status === "ready" ? (state.data.themes ?? []) : [];

  const write = (name: string) => {
    focusChat();
    fillChat(themePrompt(name));
  };

  const tabs: { id: SalesPlatform | null; label: string; n: number | null }[] = [
    { id: null, label: "All", n: counts?.total ?? null },
    ...SALES_PLATFORMS.map((p) => ({ id: p, label: PLATFORM_LABEL[p], n: counts?.bySource[p] ?? null })),
  ];
  const status = counts
    ? [plural(counts.total, "conversation", "conversations"), counts.thisWeek > 0 ? `+${counts.thisWeek} this week` : null].filter(Boolean).join(" · ")
    : null;

  return (
    <div className="@container/uip mx-auto box-border flex w-full min-w-0 flex-col gap-4 px-6 pt-6 pb-12 max-sm:px-4 max-sm:pt-4 max-sm:pb-10 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text max-w-[1180px]" data-testid="v2-library">
      <PageHeader title="Library" status={status}>
        <nav aria-label="Filter by source" className="flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const on = t.id === source;
            return (
              <Link
                key={t.id ?? "all"}
                href={t.id ? `/app/library?source=${t.id}` : "/app/library"}
                scroll={false}
                aria-current={on ? "page" : undefined}
                data-testid="library-filter"
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full border border-input bg-card px-2.5 text-[13px] font-medium whitespace-nowrap text-foreground no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[empty]:text-subtle aria-[current=page]:border-primary aria-[current=page]:bg-primary-wash aria-[current=page]:text-primary-text pointer-coarse:min-h-10"
                data-empty={t.n === 0 && !on ? "" : undefined}
              >
                {t.id && hasLogo(t.id) ? <PlatformMark platform={t.id} size={14} /> : null}
                <span className={t.id && hasLogo(t.id) ? "v2-visually-hidden" : undefined}>{t.label}</span>{" "}
                {t.n !== null ? <span className="font-normal text-muted-foreground [[aria-current=page]>&]:text-inherit tabular-nums">{t.n}</span> : null}
              </Link>
            );
          })}
        </nav>
      </PageHeader>

      {state.status === "loading" ? <p className="text-sm leading-normal text-muted-foreground">Loading…</p> : null}
      {state.status === "error" ? <p className="text-sm leading-normal text-muted-foreground">{state.message}</p> : null}
      {state.status === "ready" && themes.length === 0 ? (
        <div className={cn(surface, empty)} data-testid="library-empty">
          <p className={emptyTitle}>{source ? `Nothing from ${PLATFORM_LABEL[source]} yet.` : "Nothing saved yet."}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href="/app/agents/reddit" className={buttonVariants({ variant: "outline" })}>
              Open Reddit
            </Link>
          </div>
        </div>
      ) : null}
      {themes.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,380px),1fr))] gap-4">
          {themes.map((theme) => (
            <ThemeCard key={theme.id} theme={theme} onWrite={write} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
