"use client";

import { priceLabel } from "@/lib/billing/credits";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { AddCredits } from "@/components/billing/AddCredits";
import { isPlanRequired } from "@/lib/plan-required";
import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { useLive } from "@/components/clipping/useLive";
import { costLine } from "@/lib/cmo/jobs/price-card";
import { JOB_PRICES } from "@/lib/cmo/jobs/progress";
import { profileOf } from "@/lib/cmo/platforms";
import { FACEBOOK_HOME, LINKEDIN_SHARE, threadsIntent, xIntent } from "@/lib/departments/publish/intent";
import { liveCheck, REDDIT_TITLE_MAX } from "@/lib/composer/live-check";
import { sampleCheck, sampleContext } from "@/lib/composer/sample";
import { COMPOSE_PLATFORMS, type AccountContext, type ComposeCheckOutput, type ComposeIssue, type ComposePlatform, type ComposerContext, type SubredditContext } from "@/lib/composer/types";
import { createClient } from "@/lib/supabase/client";

import { useDashboard } from "@/components/dashboard/useDashboard";

import { PageHeader } from "./PageHeader";
import { PlatformBadge } from "./platform-logos";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, chipDot, disclosure, fieldLabel, icon, segment, surface, surfaceHead } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";

/** A content item id, checked before it goes back to the server in `replaces`. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Composer (spec docs/superpowers/specs/2026-11-25-composer-design.md): the founder writes the post; Ferreto shows
 * the sub's rules and whether the account is ready before they start, flags sentences in code on every change, and on
 * a button checks the post with AI against the sub's rules and no-ai-slop. Ferreto never writes the Reddit post and
 * never posts: the last step is Copy and open, from the founder's own account.
 *
 * The context and the check come from the data part (`GET /api/v1/composer/context`, the `compose_check` run);
 * `?sample=1` uses `lib/composer/sample.ts` instead, so the screen works before they are live.
 */

const LABEL: Record<ComposePlatform, string> = { reddit: "Reddit", x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook" };
const SUB_NAME = /^[A-Za-z0-9_]{2,21}$/;
const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;
// The check's price until the data part adds `compose_check` to `JOB_PRICES` (plan: `cmo_job_price('compose_check') = 1`).
const CHECK_CREDITS = JOB_PRICES.compose_check ?? 1;
// `cmo_runs.input` holds at most 4,096 bytes (its CHECK); the rest of the input (platform, sub, keys) fits in the margin.
const CHECK_INPUT_MAX = 4_000;
/** The route takes up to 3,000 characters of post (`POST /cmo/runs`, compose_check). */
const CHECK_BODY_MAX = 3_000;

const EMPTY_ACCOUNT: AccountContext = { username: null, karma: null, accountCreatedAt: null, postsInSub: null, lastPostInSubAt: null };
const localContext = (platform: ComposePlatform, account: AccountContext = EMPTY_ACCOUNT): ComposerContext => ({
  platform,
  subreddit: null,
  account,
  readiness: { level: platform === "reddit" ? "unknown" : "ready", reasons: [] },
});

const cleanSub = (s: string) => s.trim().replace(/^\/?r\//i, "");
const cleanUser = (s: string) => s.trim().replace(/^\/?u\//i, "");
const issueKey = (i: ComposeIssue) => `${i.source}\u0000${i.field}\u0000${i.rule}\u0000${i.quote}`;

/** The draft kept on this device per platform and sub, so a reload or a detour to Settings does not lose it. */
const draftKey = (platform: ComposePlatform, sub: string) => `ferreto.composer.${platform}${platform === "reddit" ? `.${sub.toLowerCase()}` : ""}`;
function loadDraft(key: string): { title: string; body: string } | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === "object" && typeof (v as { body?: unknown }).body === "string")
      return { title: typeof (v as { title?: unknown }).title === "string" ? (v as { title: string }).title : "", body: (v as { body: string }).body };
  } catch {
    // Storage blocked or a bad value: start empty.
  }
  return null;
}
function saveDraft(key: string, title: string, body: string) {
  try {
    if (!title && !body) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify({ title, body }));
  } catch {
    // Private window or full storage: the draft lives in the page only.
  }
}

/** Where Copy and open goes: Reddit's submit page for the sub, or the platform's composer. */
function openTarget(platform: ComposePlatform, sub: string, title: string, body: string): { url: string; label: string } {
  switch (platform) {
    case "reddit": {
      const q = new URLSearchParams({ title, text: body });
      return { url: `https://www.reddit.com/r/${encodeURIComponent(sub)}/submit?${q.toString()}`, label: `Copy and open r/${sub}` };
    }
    case "x":
      return { url: xIntent(body), label: "Copy and open X" };
    case "threads":
      return { url: threadsIntent(body), label: "Copy and open Threads" };
    case "linkedin":
      return { url: LINKEDIN_SHARE, label: "Copy and open LinkedIn" };
    // Facebook has no share intent that prefills a Page post, so this opens Facebook and the text is on the
    // clipboard. A Page the founder connected posts through Zernio instead, from the card.
    case "facebook":
      return { url: FACEBOOK_HOME, label: "Copy and open Facebook" };
  }
}

/** The text with each flagged quote underlined, drawn behind the textarea (same font and wrap) so the marks sit under the words. */
function Marks({ text, issues }: { text: string; issues: ComposeIssue[] }) {
  const ranges: { from: number; to: number; block: boolean }[] = [];
  for (const i of issues) {
    if (!i.quote) continue;
    const from = text.indexOf(i.quote);
    if (from >= 0) ranges.push({ from, to: from + i.quote.length, block: i.severity === "block" });
  }
  ranges.sort((a, b) => a.from - b.from);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.from < at) continue;
    if (r.from > at) parts.push(text.slice(at, r.from));
    parts.push(
      <mark key={r.from} data-testid="composer-mark" className="bg-transparent text-transparent underline decoration-[var(--warn)] decoration-wavy underline-offset-4 [text-decoration-skip-ink:none] data-block:rounded-[3px] data-block:bg-[var(--danger-wash)] data-block:decoration-[var(--danger)]" data-block={r.block || undefined}>
        {text.slice(r.from, r.to)}
      </mark>,
    );
    at = r.to;
  }
  parts.push(text.slice(at));
  // A trailing newline needs a character after it, or the backdrop is one line shorter than the textarea.
  return <>{parts}{"​"}</>;
}

function Editor({ id, label, value, onChange, issues, rows, maxLength, single }: { id: string; label: string; value: string; onChange: (v: string) => void; issues: ComposeIssue[]; rows: number; maxLength?: number; single?: boolean }) {
  const back = useRef<HTMLDivElement>(null);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-semibold text-muted-foreground">
        {label}
      </label>
      <div className="group/editor relative rounded-[var(--r-lg)] border border-input bg-card focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--accent)]" data-single={single || undefined}>
        <div className="pointer-events-none absolute inset-0 overflow-hidden px-3.5 py-3 text-transparent m-0 [font-family:inherit] text-[15px] leading-[1.6] font-normal tracking-normal [overflow-wrap:break-word] break-normal whitespace-pre-wrap [tab-size:4] group-data-single/editor:font-semibold" ref={back} aria-hidden="true">
          <Marks text={value} issues={issues} />
        </div>
        <textarea
          id={id}
          className="relative block min-h-0 w-full resize-y border-0 bg-transparent px-3.5 py-3 text-foreground caret-foreground outline-0 m-0 [font-family:inherit] text-[15px] leading-[1.6] font-normal tracking-normal [overflow-wrap:break-word] break-normal whitespace-pre-wrap [tab-size:4] group-data-single/editor:resize-none group-data-single/editor:overflow-hidden group-data-single/editor:font-semibold group-data-single/editor:[field-sizing:content]"
          rows={rows}
          value={value}
          maxLength={maxLength}
          spellCheck
          onChange={(e) => onChange(single ? e.target.value.replace(/\n/g, " ") : e.target.value)}
          onScroll={(e) => {
            if (back.current) back.current.scrollTop = e.currentTarget.scrollTop;
          }}
          data-testid={`composer-${id.replace(/^composer-/, "")}`}
        />
      </div>
    </div>
  );
}

/** A Threads chain's boxes, kept on this device next to the draft (its text is the boxes joined by a blank line). */
const THREADS_POST_MAX = 500;
const CHAIN_MAX = 25;
function loadChain(key: string, body: string): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(`${key}.chain`) ?? "null") as unknown;
    if (Array.isArray(v) && v.length && v.every((p) => typeof p === "string") && (v as string[]).join("\n\n") === body) return v as string[];
  } catch {
    // Storage blocked or a bad value: one box with the draft.
  }
  return [body];
}
function saveChain(key: string, chain: string[]) {
  try {
    if (chain.length < 2) window.localStorage.removeItem(`${key}.chain`);
    else window.localStorage.setItem(`${key}.chain`, JSON.stringify(chain));
  } catch {
    // The draft text is still saved; only the boxes are lost on a reload.
  }
}

/**
 * A Threads chain, box by box (owner, 2026-12-20; canvas artboard 9): each box is one post of at most 500 characters,
 * the first goes out as the root and each next one replies to the one before. No numbering: that is an X habit.
 */
function ChainEditor({ parts, onChange }: { parts: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="grid gap-3" data-testid="composer-chain">
      <span className="text-[13px] font-semibold text-muted-foreground">Chain</span>
      {parts.map((part, i) => {
        const over = [...part].length > THREADS_POST_MAX;
        return (
          <div key={i} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3" data-testid="composer-chain-post">
            <span className="inline-flex size-7 items-center justify-center rounded-full border border-input text-xs tabular-nums" aria-hidden="true">
              {i + 1}
            </span>
            <div className="grid min-w-0 gap-1">
              <label htmlFor={`composer-chain-${i}`} className="text-xs leading-snug text-muted-foreground">
                {i === 0 ? "First post" : `Reply ${i}`}
              </label>
              <textarea
                id={`composer-chain-${i}`}
                className="relative block min-h-[84px] w-full resize-y rounded-md border bg-card px-3 py-2 text-foreground caret-foreground outline-0 m-0 [font-family:inherit] text-[15px] leading-[1.6] font-normal tracking-normal [overflow-wrap:break-word] break-normal whitespace-pre-wrap [tab-size:4]"
                rows={3}
                value={part}
                spellCheck
                onChange={(e) => onChange(parts.map((p, j) => (j === i ? e.target.value : p)))}
              />
              <span className="flex items-center justify-between gap-2 [&_[data-over]]:font-semibold [&_[data-over]]:text-destructive">
                <span className="text-xs leading-snug tabular-nums" data-over={over || undefined}>
                  {[...part].length}/{THREADS_POST_MAX}
                </span>
                {parts.length > 1 ? (
                  <button type="button" className={buttonVariants({ variant: "ghost", size: "sm" })} onClick={() => onChange(parts.filter((_, j) => j !== i))} aria-label={`Remove post ${i + 1}`}>
                    Remove
                  </button>
                ) : null}
              </span>
            </div>
          </div>
        );
      })}
      <button type="button" className={buttonVariants({ variant: "outline" })} disabled={parts.length >= CHAIN_MAX} onClick={() => onChange([...parts, ""])} data-testid="composer-chain-add">
        Add a post
      </button>
    </div>
  );
}

const LEVEL: Record<ComposerContext["readiness"]["level"], [string, "ok" | "warn" | undefined]> = {
  ready: ["Account ready", "ok"],
  caution: ["Go carefully", "warn"],
  not_ready: ["Account not ready", "warn"],
  unknown: ["Account unknown", undefined],
};

const VERDICT: Partial<Record<SubredditContext["verdict"], string>> = {
  requires_disclosure: "say you built it",
  no_product_mention: "no product mentions",
  skip: "not a place to post about a product",
};

/** The rules' summary line, so they can stay folded: "11 rules · 100 karma · accounts 30+ days · promotion in a weekly thread". */
function rulesSummary(s: SubredditContext): string {
  const parts = [`${s.rules.length} ${s.rules.length === 1 ? "rule" : "rules"}`];
  if (s.megathread) parts.push("promotion in a weekly thread");
  if (s.noAiPosts) parts.push("no AI-written posts");
  if (VERDICT[s.verdict]) parts.push(VERDICT[s.verdict]!);
  return parts.join(" · ");
}

function accountLine(a: AccountContext, sub: string): string {
  const parts: string[] = [];
  if (a.karma !== null) parts.push(`${a.karma.toLocaleString("en-US")} karma`);
  if (a.accountCreatedAt) {
    const months = Math.max(0, Math.floor((Date.now() - new Date(a.accountCreatedAt).getTime()) / (30.44 * 86_400_000)));
    parts.push(months >= 12 ? `${Math.floor(months / 12)} ${months >= 24 ? "years" : "year"}` : `${months} ${months === 1 ? "month" : "months"}`);
  }
  // Null: the search could not tell (no username, a free account, or a page of posts elsewhere).
  if (a.postsInSub !== null) parts.push(`${a.postsInSub} ${a.postsInSub === 1 ? "post" : "posts"} in r/${sub} this year`);
  return parts.join(" · ");
}

function BeforeYouWrite({ context, sub, loading, error }: { context: ComposerContext; sub: string; loading: boolean; error: string | null }) {
  const s = context.subreddit;
  const [label, tone] = LEVEL[context.readiness.level];
  return (
    <section className={cn(surface, "[&>div:first-child]:mb-2 [&_h2]:[overflow-wrap:anywhere]")} aria-labelledby="cmp-before-title" data-testid="composer-before">
      <div className={surfaceHead}>
        <h2 id="cmp-before-title">{s ? `Before you post in r/${s.name}` : "Before you write"}</h2>
        {s ? (
          <span className={chip} data-tone={tone} data-testid="composer-readiness" data-level={context.readiness.level}>
            {label}
          </span>
        ) : null}
      </div>
      {error ? (
        <p className="text-sm leading-normal text-warning" role="alert">
          {error}
        </p>
      ) : null}
      {loading && !s ? <p className="text-sm leading-normal text-muted-foreground">Reading r/{sub}&apos;s rules…</p> : null}
      {s ? (
        <div className="flex min-w-0 flex-col gap-3">
          <p className="text-sm leading-normal">
            <b>Account:</b> {[context.account.username ? `u/${context.account.username}` : "", accountLine(context.account, s.name)].filter(Boolean).join(" · ") || "not added yet"}
          </p>
          {context.readiness.level === "unknown" ? (
            <p className="text-sm leading-normal text-muted-foreground">
              Add your karma and account age in <Link href="/app/settings#settings-reddit">Settings</Link> (as on your Reddit profile) to see if r/{s.name} will let the post through.
            </p>
          ) : null}
          {context.readiness.reasons.length ? (
            <ul className="m-0 list-disc rounded-md bg-warning-wash py-2 pr-3 pl-7 text-[13.5px]" data-testid="composer-reasons">
              {context.readiness.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : null}
          {s.noAiPosts ? (
            <p className="text-sm leading-normal" data-testid="composer-no-ai" role="status">
              <b>r/{s.name} does not allow AI-drafted posts.</b> Write it in your own words. Ferreto checks what you
              wrote against the rules, and never writes the post for you here.
            </p>
          ) : null}
          {s.summary ? <p className="text-sm leading-normal">{s.summary}</p> : null}
          {/* Folded, so Title and Body stay on screen (2026-11-28: eleven rules pushed them below the fold). The summary
              names the limits that decide whether the post stays up. */}
          {s.rules.length || s.submitText || s.guide.avoid.length || s.guide.use.length ? (
            <details className={cn(disclosure, "[&>summary]:before:mt-1.5 [&>summary]:before:flex-none [&>summary]:items-start [&>summary]:py-1 [&>summary]:text-[13.5px] [&>summary]:leading-[1.45] [&>summary]:font-normal [&>summary]:text-foreground [&>summary>span]:min-w-0 [&>summary>span]:[overflow-wrap:anywhere] [&>summary_b]:font-semibold [&_ol]:m-0 [&_ol]:flex [&_ol]:list-decimal [&_ol]:flex-col [&_ol]:gap-1.5 [&_ol]:pl-[26px] [&_ol]:text-[13.5px] [&_li]:marker:font-semibold [&_li]:marker:text-muted-foreground")} open={s.rules.length <= 4}>
              <summary data-testid="composer-rules-summary">
                <span>
                  <b>Rules of r/{s.name}</b> · {rulesSummary(s)}
                </span>
              </summary>
              <div className="flex min-w-0 flex-col gap-3">
                {s.rules.length ? (
                  <ol data-testid="composer-rules">
                    {s.rules.map((r) => (
                      <li key={r.n} value={r.n}>
                        <b>{r.title}</b>
                        {r.text ? <div className="text-xs leading-snug text-muted-foreground">{r.text}</div> : null}
                      </li>
                    ))}
                  </ol>
                ) : null}
                {s.submitText ? (
                  <div>
                    <p className={fieldLabel}>What r/{s.name} asks before you post</p>
                    <p className="text-xs leading-snug text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{s.submitText}</p>
                  </div>
                ) : null}
                {s.guide.avoid.length || s.guide.use.length ? (
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 text-[13.5px] [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-[18px]">
                    {s.guide.avoid.length ? (
                      <div>
                        <p className={fieldLabel}>Avoid</p>
                        <ul>
                          {s.guide.avoid.map((a) => (
                            <li key={a}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {s.guide.use.length ? (
                      <div>
                        <p className={fieldLabel}>Use</p>
                        <ul>
                          {s.guide.use.map((u) => (
                            <li key={u}>{u}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
          <p className="text-xs leading-snug text-subtle">
            Rules read {new Date(s.readAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function IssueList({ issues, onApply, onIgnore }: { issues: ComposeIssue[]; onApply: (i: ComposeIssue) => void; onIgnore: (i: ComposeIssue) => void }) {
  if (!issues.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="What to fix" data-testid="composer-issues">
      {issues.map((i) => (
        <li key={issueKey(i)} className="flex flex-col gap-1.5 rounded-md border bg-background p-3 text-[13.5px]" data-severity={i.severity} data-source={i.source} data-testid="composer-issue">
          <div className="flex flex-wrap items-center gap-2">
            <span className={chip} data-tone={i.severity === "block" ? "danger" : "warn"}>{i.severity === "block" ? "Fix" : "Check"}</span>
            <b>{i.rule}</b>
            {i.source === "ai" ? <span className="text-muted-foreground">· AI check</span> : null}
          </div>
          {i.quote ? <q className="block border-l-2 border-input pl-2 text-foreground not-italic [quotes:none] [overflow-wrap:anywhere]">{i.quote}</q> : null}
          <div className="text-muted-foreground">{i.why}</div>
          {i.suggestion ? (
            <div className="text-muted-foreground [&_span]:text-foreground">
              Try: <span>{i.suggestion}</span>
            </div>
          ) : null}
          {i.source === "ai" ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {i.suggestion && i.quote ? (
                <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => onApply(i)} data-testid="composer-apply">
                  Apply
                </button>
              ) : null}
              <button type="button" className={buttonVariants({ variant: "ghost", size: "sm" })} onClick={() => onIgnore(i)} data-testid="composer-ignore">
                Ignore
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type Run = { id: string; status: string; error: string | null; output: unknown };

/** The run's output if it has the check's shape; anything else is treated as a failed check, never shown raw. */
function checkOutput(output: unknown): ComposeCheckOutput | null {
  if (!output || typeof output !== "object") return null;
  const o = output as Partial<ComposeCheckOutput>;
  if ((o.verdict !== "ok" && o.verdict !== "fix") || !Array.isArray(o.issues)) return null;
  const issues = o.issues.filter(
    (i): i is ComposeIssue =>
      !!i && typeof i === "object" && typeof i.quote === "string" && (i.field === "title" || i.field === "body") && typeof i.rule === "string" && (i.severity === "block" || i.severity === "warn") && typeof i.why === "string",
  );
  return { verdict: o.verdict, summary: typeof o.summary === "string" ? o.summary : "", issues: issues.map((i) => ({ ...i, source: "ai", suggestion: typeof i.suggestion === "string" ? i.suggestion : null })) };
}

/**
 * The composer page, or the same composer in a sheet over Posts (owner, 2026-11-29: "a button that opens the composer").
 * In a sheet (`onClose`) it starts on `startPlatform` and does not read or rewrite the page's address.
 * `embedded` is the channel agent's tab (owner, 2026-12-19): the page already says which channel this is, so the
 * platform picker and the Post tabs go, and the founder cannot write for a channel they did not open.
 */
export function Composer({ onClose, startPlatform = "reddit", embedded = false }: { onClose?: () => void; startPlatform?: ComposePlatform; embedded?: boolean } = {}) {
  const { state: dashState } = useDashboard();
  const dashboardAgents = dashState.status === "ready" ? dashState.data.agents : [];
  const [sample, setSample] = useState(false);
  const [platform, setPlatform] = useState<ComposePlatform>("reddit");
  const [subInput, setSubInput] = useState("");
  const [sub, setSub] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  // Threads only: the chain's boxes; `body` is always them joined by a blank line, so the checks read one text.
  const [chain, setChain] = useState<string[]>([""]);
  // Posting through Zernio (owner, 2026-12-20): a time the founder picks, or the next free one of the plan.
  const [when, setWhen] = useState("");
  const [scheduling, setScheduling] = useState<"" | "picked" | "auto">("");
  const [scheduled, setScheduled] = useState<string | null>(null);
  /** The draft "Open in Composer" came from: scheduling this replaces it, so the unedited draft never goes out. */
  const [replaces, setReplaces] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [products, setProducts] = useState<string[]>([]);
  const [context, setContext] = useState<ComposerContext>(() => localContext("reddit"));
  const [loading, setLoading] = useState(false);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [userInput, setUserInput] = useState("");
  const [userNote, setUserNote] = useState<string | null>(null);
  const [aiIssues, setAiIssues] = useState<ComposeIssue[]>([]);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [checkStep, setCheckStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [checkError, setCheckError] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [planFor, setPlanFor] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // Set with the start values in one batch: the draft effect waits for it, so it never loads or saves under the
  // defaults from before the address was read (which would swap out the text a draft card passed in).
  const [booted, setBooted] = useState(false);
  // The platform and sub the shown draft belongs to: a change of either swaps in that one's saved draft.
  const lastKey = useRef(draftKey("reddit", ""));
  const asked = useRef(0);
  // The draft a check was started for: its results show only on that draft.
  const checkedKey = useRef<string | null>(null);

  // The page's start: `?platform=x&sub=SaaS&text=…` (a draft card's "Open in Composer", Sales' "Write it yourself").
  // The text is read once and taken out of the address, so a reload does not paste it over what the founder wrote.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const isSample = q.get("sample") === "1";
    setSample(isSample);
    const p = onClose || embedded ? null : q.get("platform");
    const start: ComposePlatform = (COMPOSE_PLATFORMS as readonly string[]).includes(p ?? "") ? (p as ComposePlatform) : startPlatform;
    const s = onClose ? "" : cleanSub(q.get("sub") ?? "");
    const startSub = SUB_NAME.test(s) ? s : "";
    lastKey.current = draftKey(start, startSub);
    setBooted(true);
    setPlatform(start);
    setSubInput(startSub);
    setSub(startSub);
    const text = onClose ? null : q.get("text");
    const saved = loadDraft(draftKey(start, startSub));
    const draft = onClose ? null : q.get("replaces");
    if (text) {
      setBody(text.slice(0, 40_000));
      setTitle("");
      if (draft && UUID.test(draft)) setReplaces(draft);
      q.delete("text");
      q.delete("replaces");
      window.history.replaceState(null, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`);
    } else if (saved) {
      setTitle(saved.title);
      setBody(saved.body);
    }
    if (isSample) setProducts(["Ferreto"]);
    else
      void createClient()
        .from("marketing_documents_latest")
        .select("body")
        .eq("kind", "product")
        .limit(1)
        .maybeSingle()
        .then(({ data }) => {
          const name = (data as { body?: { name?: unknown } } | null)?.body?.name;
          if (typeof name === "string" && name.trim()) setProducts([name.trim()]);
        });
    // Read once: the sheet keeps its start platform while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The draft follows the platform and the sub it is written for.
  const key = draftKey(platform, sub);
  useEffect(() => {
    if (!booted) return;
    if (lastKey.current !== key) {
      // Save what is in the editor under the key it was written for, then load the new key's draft. A new key with no
      // draft keeps the text (review 2026-11-25: typing a sub cleared a post written before it).
      saveDraft(lastKey.current, title, body);
      lastKey.current = key;
      const saved = loadDraft(key);
      if (saved && (saved.title || saved.body)) {
        setTitle(saved.title);
        setBody(saved.body);
      }
      setAiIssues([]);
      setAiSummary(null);
      return;
    }
    const t = setTimeout(() => saveDraft(key, title, body), 400);
    return () => clearTimeout(t);
  }, [booted, key, title, body]);

  // Threads: the boxes come back from this device once the draft is in, and every change of a box is the text.
  // Typing in a box keeps the two equal (`changeChain`); anything else that sets the text (a saved draft, a draft card's
  // "Open in Composer", an applied suggestion) rebuilds the boxes, so what shows is always what would be sent.
  useEffect(() => {
    if (booted && platform === "threads" && chain.join("\n\n") !== body) setChain(loadChain(key, body));
  }, [booted, platform, key, body, chain]);
  function changeChain(next: string[]) {
    setChain(next);
    setBody(next.join("\n\n"));
    saveChain(key, next);
  }

  // The sub is read when the founder pauses typing (900 ms), leaves the field or presses Enter: not on every key, as
  // each new sub may cost a provider read (review 2026-11-25), and not only on blur, which left the rules unread while
  // the founder went straight to the title (2026-11-28).
  function commitSub() {
    const s = cleanSub(subInput);
    if (s === "" || SUB_NAME.test(s)) setSub(s);
  }
  useEffect(() => {
    if (!booted) return;
    const t = setTimeout(() => {
      const s = cleanSub(subInput);
      if (s === "" || SUB_NAME.test(s)) setSub(s);
    }, 900);
    return () => clearTimeout(t);
  }, [booted, subInput]);

  const loadContext = useCallback(async () => {
    if (platform !== "reddit") {
      setContext((was) => localContext(platform, was.account));
      setCtxError(null);
      return;
    }
    if (!sub) {
      setContext((was) => localContext("reddit", was.account));
      setCtxError(null);
      if (sample) return;
      // The account saved in Settings › Reddit, before any sub is typed (2026-11-28: the username stayed empty until a
      // sub's rules loaded). Without a sub the route reads only the profile: no provider, no credit.
      const ask = ++asked.current;
      try {
        const ctx = await api<ComposerContext>(`/composer/context?${new URLSearchParams({ platform: "reddit" })}`);
        if (ask !== asked.current) return;
        setContext((was) => ({ ...was, account: ctx.account }));
        setUserInput((u) => u || ctx.account.username || "");
      } catch {
        // Not read: the field stays empty for the founder to fill, as before.
      } finally {
        if (ask === asked.current) setLoading(false);
      }
      return;
    }
    if (sample) {
      setContext(sampleContext("reddit", sub));
      setUserInput((u) => u || "my_handle");
      return;
    }
    setLoading(true);
    setCtxError(null);
    // Only the newest request lands: an older answer for another sub never replaces it.
    const ask = ++asked.current;
    try {
      const ctx = await api<ComposerContext>(`/composer/context?${new URLSearchParams({ platform, subreddit: sub })}`);
      if (ask !== asked.current) return;
      setContext(ctx);
      setUserInput((u) => u || ctx.account.username || "");
    } catch (err) {
      if (ask !== asked.current) return;
      setContext((was) => localContext("reddit", was.account));
      setCtxError(err instanceof ApiError && err.status === 404 ? `r/${sub} was not found.` : err instanceof Error ? err.message : "Reddit did not answer. Try again in a minute.");
    } finally {
      if (ask === asked.current) setLoading(false);
    }
  }, [platform, sub, sample]);
  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  async function saveUsername() {
    const u = cleanUser(userInput);
    if (u === (context.account.username ?? "")) return;
    if (u && !USERNAME.test(u)) {
      setUserNote("A Reddit username is 3 to 20 letters, numbers, - or _.");
      return;
    }
    setUserNote(null);
    if (sample) {
      setUserNote("Saved.");
      return;
    }
    try {
      // Karma and account month go with it: the save writes all three (review 2026-11-25).
      const a = context.account;
      await api<AccountContext>("/composer/account", jsonBody({ username: u, karma: a.karma, accountCreatedAt: a.accountCreatedAt ? a.accountCreatedAt.slice(0, 7) : null }, "PUT"));
      setUserNote("Saved.");
      void loadContext();
    } catch (err) {
      setUserNote(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  // Live checks, every change, in code: no credits, no network.
  // Threads is written box by box: each box has its own 500 count (`ChainEditor`), so the whole text's length is not a
  // problem there — counted as one post, a two-box chain read as "over 500" and locked scheduling.
  const codeIssues = useMemo(
    () => liveCheck({ platform, title, body, context, products }).filter((i) => !(platform === "threads" && i.rule === "Length")),
    [platform, title, body, context, products],
  );
  // AI issues stay only while their sentence is still in the post: an edited or applied sentence drops its issue.
  const shownAi = aiIssues.filter((i) => !ignored.has(issueKey(i)) && (i.field === "title" ? title : body).includes(i.quote) && !(platform === "threads" && i.rule === "Length"));
  const issues = [...shownAi, ...codeIssues];
  const blocks = issues.filter((i) => i.severity === "block").length;

  // The check being followed (Realtime, with useLive's poll as the fallback); the row is read again under RLS.
  const active = run !== null && (run.status === "queued" || run.status === "running");
  const runRef = useRef(run);
  runRef.current = run;
  const refreshRun = useCallback(async (id?: string) => {
    const target = id ?? runRef.current?.id;
    if (!target) return;
    const { data } = await createClient().from("cmo_runs").select("id, status, error, output").eq("id", target).maybeSingle();
    if (!data) return;
    const next = data as Run;
    setRun(next);
    if (next.status === "done") {
      if (checkedKey.current !== lastKey.current) return;
      const out = checkOutput(next.output);
      if (!out) {
        setCheckError("The check did not come back readable. Try it again.");
        return;
      }
      setAiIssues(out.issues);
      setAiSummary(out.summary || (out.verdict === "ok" ? "Nothing to fix against these rules." : null));
      setIgnored(new Set());
    } else if (next.status === "failed") setCheckError(next.error ?? "The check failed. Your credit is refunded.");
  }, []);
  useLive("cmo_runs", active ? `id=eq.${run!.id}` : null, () => void refreshRun(), active, true, "composer");

  const input = { platform, ...(platform === "reddit" ? { subreddit: sub, title } : {}), body };
  const inputBytes = new TextEncoder().encode(JSON.stringify(input)).length;
  const canCheck = body.trim().length > 0 && (platform !== "reddit" || (sub !== "" && context.subreddit !== null)) && inputBytes <= CHECK_INPUT_MAX && body.trim().length <= CHECK_BODY_MAX;

  async function startCheck() {
    setCheckStep("busy");
    setCheckError(null);
    if (sample) {
      const out = sampleCheck(body);
      setAiIssues(out.issues.map((i) => ({ ...i, source: "ai" })));
      setAiSummary(out.summary);
      setIgnored(new Set());
      setCheckStep("idle");
      return;
    }
    try {
      checkedKey.current = lastKey.current;
      const started = await api<{ id: string; status: string }>("/cmo/runs", jsonBody({ kind: "compose_check", input }));
      setRun({ id: started.id, status: started.status, error: null, output: null });
      setCheckStep("idle");
      // A fast check may be done before Realtime subscribes: read it once now.
      void refreshRun(started.id);
    } catch (err) {
      setCheckStep("confirm");
      setRun(null);
      if (isPlanRequired(err)) {
        setCheckStep("idle");
        setPlanFor("check your post");
        return;
      }
      setCheckError(err instanceof Error ? err.message : "Could not start the check. Please try again.");
    }
  }
  function apply(i: ComposeIssue) {
    if (!i.suggestion || !i.quote) return;
    // A function, so "$" in a suggestion is text, not a replacement pattern.
    if (i.field === "title") setTitle((t) => t.replace(i.quote, () => i.suggestion!).slice(0, REDDIT_TITLE_MAX));
    else if (platform === "threads") {
      const at = chain.findIndex((p) => p.includes(i.quote));
      if (at >= 0) changeChain(chain.map((p, j) => (j === at ? p.replace(i.quote, () => i.suggestion!) : p)));
    } else setBody((b) => b.replace(i.quote, () => i.suggestion!));
    // Applied is decided: a suggestion that keeps the sentence in it must not leave the issue standing.
    ignore(i);
  }
  function ignore(i: ComposeIssue) {
    setIgnored((s) => new Set(s).add(issueKey(i)));
  }

  const parts = chain.map((p) => p.trim()).filter(Boolean);
  async function schedule(mode: "picked" | "auto") {
    setScheduling(mode);
    setScheduleError(null);
    setScheduled(null);
    try {
      if (sample) {
        setScheduled("Sample data: nothing was scheduled.");
        return;
      }
      const out = await api<{ publish_at: string; status: string; note: string | null }>(
        "/composer/schedule",
        jsonBody({
          platform,
          text: body,
          ...(platform === "threads" && parts.length > 1 ? { chain: parts } : {}),
          ...(mode === "picked" ? { at: new Date(when).toISOString() } : {}),
          ...(replaces ? { replaces } : {}),
        }),
      );
      const at = new Date(out.publish_at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      setScheduled(
        out.status === "waiting"
          ? `Scheduled for ${at} on ${LABEL[platform]}. It goes out from your connected account.`
          : `${out.note ?? "That time was not free."} It waits on a card for ${at}: approve it on the Feed.`,
      );
      setBody("");
      setChain([""]);
      setReplaces(null);
      saveDraft(key, "", "");
      saveChain(key, []);
      setWhen("");
    } catch (err) {
      if (isPlanRequired(err)) setPlanFor("schedule your post");
      else setScheduleError(err instanceof Error ? err.message : "That did not schedule. Try again in a moment.");
    } finally {
      setScheduling("");
    }
  }

  async function copyAndOpen() {
    const target = openTarget(platform, sub, title, body);
    const text = platform === "reddit" ? `${title}\n\n${body}` : body;
    // The copy starts first, while this page has focus, and the tab opens in the same click (a late open is blocked).
    setCopyFailed(false);
    const copying = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));
    window.open(target.url, "_blank", "noopener,noreferrer");
    try {
      await copying;
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopyFailed(true);
    }
  }

  const profile = platform === "reddit" ? null : profileOf(platform);
  const where = platform === "reddit" ? (sub ? `r/${sub}` : "the sub") : LABEL[platform];
  const target = openTarget(platform, sub || "", title, body);
  // Reddit never has an account to connect — the founder always posts it by hand — so it is never "offline".
  const offline = platform !== "reddit" && dashboardAgents.find((a) => a.channel === platform)?.state === "off";
  const canOpen = body.trim().length > 0 && (platform !== "reddit" || (sub !== "" && title.trim().length > 0));
  // X, Threads, LinkedIn and a Facebook Page go out through Zernio from the connected account; Reddit, and a channel
  // with nothing connected, are copied and posted by hand.
  const viaZernio = platform !== "reddit" && !offline;
  const fits =
    platform === "threads"
      ? parts.length > 0 && parts.length === chain.filter((p) => p.trim()).length && parts.every((p) => [...p].length <= THREADS_POST_MAX)
      : profile !== null && body.trim().length > 0 && body.length <= profile.limit;
  const pickedAt = when ? Date.parse(when) : NaN;
  const canSchedule = viaZernio && fits && blocks === 0 && scheduling === "";

  const Frame = embedded ? "div" : "main";
  return (
    <div className={cn("mx-auto flex max-w-[1320px] flex-wrap gap-6 max-sm:gap-4", !embedded && "px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8", "text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2")} data-testid="v2-composer">
      <Frame className="min-w-0 flex-[999_1_600px] flex flex-col gap-3">
        {/* On its own page it is one of Post's tabs; with `onClose` it sits over another page and has its own Close. */}
        <PageHeader
          title={embedded ? `Write ${platform === "x" ? "an" : "a"} ${LABEL[platform]} post` : "Composer"}
          level={embedded ? "h2" : "h1"}
          className="mb-0 max-sm:mb-0"
          status={embedded && offline ? `${LABEL[platform]} has no account connected, so nothing goes out on its own. You can still open it and post this by hand.` : undefined}
          actions={
            <>
              {sample ? <span className={chip}>Sample data</span> : null}
              {onClose ? (
                <button type="button" className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Close" title="Close" onClick={onClose} data-testid="composer-close">
                  <svg className={icon} viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              ) : null}
            </>
          }
        />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
          {embedded ? null : (
          <span role="group" aria-label="Write for" className={cn(segment, "flex-wrap [&>button]:min-w-9 [&>button]:justify-center [&>button]:gap-1.5 [&>button]:px-2 [&_.pl-badge]:!rounded-[4px]")}>
            {COMPOSE_PLATFORMS.map((p) => (
              <button key={p} type="button" aria-pressed={platform === p} onClick={() => setPlatform(p)} data-testid={`composer-platform-${p}`} aria-label={LABEL[p]} title={LABEL[p]}>
                <PlatformBadge platform={p} size={18} />
              </button>
            ))}
          </span>
          )}
          {platform === "reddit" ? (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
              <label className="inline-flex min-h-8 min-w-0 items-center gap-0.5 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--accent)] pointer-coarse:min-h-11 [&_input]:w-[130px] [&_input]:min-w-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-foreground [&_input]:outline-0">
                <span aria-hidden="true">r/</span>
                <input type="text" value={subInput} onChange={(e) => setSubInput(e.target.value)} onBlur={commitSub} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitSub(); } }} placeholder="SaaS" aria-label="Subreddit" maxLength={24} data-testid="composer-sub" />
              </label>
              <label className="inline-flex min-h-8 min-w-0 items-center gap-0.5 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--accent)] pointer-coarse:min-h-11 [&_input]:w-[130px] [&_input]:min-w-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-foreground [&_input]:outline-0">
                <span aria-hidden="true">u/</span>
                <input type="text" value={userInput} onChange={(e) => setUserInput(e.target.value)} onBlur={() => void saveUsername()} placeholder="your_username" aria-label="Your Reddit username" maxLength={24} data-testid="composer-username" />
              </label>
              {userNote ? (
                <span className="text-xs leading-snug text-muted-foreground" role="status">
                  {userNote}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>

        {platform === "reddit" ? <BeforeYouWrite context={context} sub={sub} loading={loading} error={ctxError} /> : null}

        {platform === "reddit" ? (
          <Editor id="composer-title" label="Title" value={title} onChange={setTitle} issues={issues.filter((i) => i.field === "title")} rows={1} maxLength={REDDIT_TITLE_MAX + 50} single />
        ) : null}
        {platform === "threads" ? (
          <ChainEditor parts={chain} onChange={changeChain} />
        ) : (
          <Editor id="composer-body" label={platform === "reddit" ? "Body" : "Post"} value={body} onChange={setBody} issues={issues.filter((i) => i.field === "body")} rows={platform === "reddit" ? 14 : 9} />
        )}
        <div className="text-right text-xs leading-snug text-muted-foreground tabular-nums" data-testid="composer-count">
          {platform === "reddit" ? `Title ${title.length}/${REDDIT_TITLE_MAX} · ` : ""}
          {platform === "threads"
            ? `${chain.length} ${chain.length === 1 ? "post" : "posts"} · up to ${THREADS_POST_MAX} characters each`
            : `${body.length.toLocaleString("en-US")}${profile ? `/${profile.limit.toLocaleString("en-US")}` : ""} characters`}
          {issues.length ? ` · ${issues.length} to look at${blocks ? `, ${blocks} to fix` : ""}` : body ? " · nothing flagged" : ""}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 max-sm:justify-stretch max-sm:[&>button]:flex-[1_1_100%] max-sm:[&>button]:whitespace-normal">
          {active ? (
            <span className={cn(chip, chipDot)} data-tone="accent">
              Checking against {where}…
            </span>
          ) : checkStep === "idle" ? (
            <button type="button" className={buttonVariants({ variant: "outline" })} disabled={!canCheck} onClick={() => setCheckStep("confirm")} data-testid="composer-check" title={inputBytes > CHECK_INPUT_MAX ? "The check reads posts up to about 3,800 characters" : undefined}>
              Check against {platform === "reddit" ? `${where} rules` : `${LABEL[platform]}'s norms`} · {priceLabel(CHECK_CREDITS)}
            </button>
          ) : (
            <span className="inline-flex max-w-[560px] flex-wrap items-center justify-end gap-2 max-sm:justify-stretch" role="group" aria-label="Confirm the check">
              <span className="text-xs leading-snug text-muted-foreground" data-testid="composer-check-cost">
                One AI pass flags sentences against {platform === "reddit" ? `${where}'s rules` : `${LABEL[platform]}'s norms`} and no-AI-slop. {costLine(CHECK_CREDITS)}
              </span>
              <button type="button" className={buttonVariants({ variant: "ghost" })} disabled={checkStep === "busy"} onClick={() => setCheckStep("idle")}>
                Cancel
              </button>
              <button type="button" className={buttonVariants({ variant: "default" })} disabled={checkStep === "busy"} onClick={() => void startCheck()} data-testid="composer-check-start">
                {checkStep === "busy" ? "Starting…" : "Check it"}
              </button>
            </span>
          )}
          {viaZernio ? null : (
            <button type="button" className={buttonVariants({ variant: "default" })} disabled={!canOpen} onClick={() => void copyAndOpen()} data-testid="composer-open">
              {copied ? "Copied · page opened" : target.label}
            </button>
          )}
        </div>
        {viaZernio ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-4 max-sm:[&>button]:flex-auto" role="group" aria-label="When it goes out" data-testid="composer-schedule">
            <label htmlFor="composer-when" className="flex-[1_1_100%] text-sm font-medium text-foreground">
              When it goes out
            </label>
            <input id="composer-when" type="datetime-local" className={cn(inputClassName, "min-h-10 w-auto min-w-0 flex-[1_1_180px] max-sm:flex-[1_1_100%]")} value={when} onChange={(e) => setWhen(e.target.value)} data-testid="composer-when" />
            <button type="button" className={buttonVariants({ variant: "outline" })} disabled={!canSchedule || !Number.isFinite(pickedAt) || pickedAt < Date.now() + 60_000} onClick={() => void schedule("picked")} data-testid="composer-schedule-at">
              {scheduling === "picked" ? "Scheduling…" : "Schedule"}
            </button>
            <button type="button" className={buttonVariants({ variant: "default" })} disabled={!canSchedule} onClick={() => void schedule("auto")} data-testid="composer-auto-schedule">
              {scheduling === "auto" ? "Scheduling…" : "Auto-schedule"}
            </button>
            {replaces ? (
              <p className="flex-[1_1_100%] text-xs leading-snug text-muted-foreground" data-testid="composer-replaces">
                Replaces the draft you opened: it comes off your calendar.{" "}
                <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setReplaces(null)}>
                  Keep both
                </button>
              </p>
            ) : null}
            <p className="text-xs leading-snug text-muted-foreground flex-[1_1_100%]">
              Goes out from your connected {LABEL[platform]} account{platform === "threads" ? ", as one chain" : ""}. Auto-schedule puts it in the next free slot of your plan.
            </p>
          </div>
        ) : null}
        {scheduled ? (
          <p className="text-sm leading-normal" role="status" data-testid="composer-scheduled">
            {scheduled}
          </p>
        ) : null}
        {scheduleError ? (
          <p className="text-sm leading-normal text-warning" role="alert" data-testid="composer-schedule-error">
            {scheduleError}
          </p>
        ) : null}
        {inputBytes > CHECK_INPUT_MAX || body.trim().length > CHECK_BODY_MAX ? <p className="text-xs leading-snug text-muted-foreground">The AI check reads posts up to 3,000 characters. The code checks above still run.</p> : null}
        {copyFailed ? (
          <p className="text-sm leading-normal text-warning" role="alert" data-testid="composer-copy-failed">
            The text was not copied. Select it above, copy it, then paste it on the page that opened.
          </p>
        ) : null}
        {checkError ? (
          <p className="text-sm leading-normal text-warning" role="alert">
            {checkError}
          </p>
        ) : null}
      </Frame>

      <aside className={cn("flex flex-[1_1_260px] flex-col gap-4 max-sm:max-w-none", !embedded && "max-w-[360px]")} aria-label="Checks">
        <section className={surface}>
          <div className={surfaceHead}>
            <h2>What to look at</h2>
            {issues.length ? <span className={cn(chip, "tabular-nums")}>{issues.length}</span> : null}
          </div>
          {aiSummary ? (
            <p className="text-sm leading-normal" data-testid="composer-ai-summary">
              {aiSummary}
            </p>
          ) : null}
          {issues.length ? <IssueList issues={issues} onApply={apply} onIgnore={ignore} /> : <p className="text-sm leading-normal text-muted-foreground">{body ? "Nothing flagged so far." : "Checks show here as you write."}</p>}
        </section>
      </aside>
      <AddCredits open={planFor !== null} onClose={() => setPlanFor(null)} action={planFor ?? undefined} />
    </div>
  );
}
