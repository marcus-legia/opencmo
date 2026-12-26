
"use client";

import { priceLabel } from "@/lib/billing/credits";
import { IdeaDraft } from "@/components/today/IdeaDraft";
import { isIdea } from "@/lib/cmo/idea";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { Button, Chip, Tabs, Toggle } from "@/components/ui";
import { bare, isTheirWords } from "@/lib/cmo/quote";
import type { CardBody, ScheduleOptions } from "@/lib/screens/approval-card";
import { DEPARTMENT_LABEL, PLATFORM_LABEL, type Platform } from "@/lib/screens/common";

import { PlatformMark, hasLogo } from "@/components/today/platform-logos";
import { THREADS_LIMIT, X_FREE_LIMIT, chainFor, xLength } from "@/lib/departments/publish/split";

import { CaptionList, charCount, type SaveCaption } from "./captions";
import { PhotoStrip } from "./post-photos";
import { formatSeconds } from "./labels";
import { AI_LABEL_PLATFORMS, PRIVACY_LABEL, TIKTOK_MUSIC_TERMS, formatWhen } from "./schedule";


import { firstLineOf, sameBody } from "@/lib/screens/first-line";

import { Badge } from "@/components/shadcn/badge";
import { buttonVariants } from "@/components/shadcn/button";
import { Label } from "@/components/shadcn/label";
import { RadioGroup, RadioGroupItem } from "@/components/shadcn/radio-group";
import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { cardState } from "./card-classes";

type Body<K extends CardBody["kind"]> = Extract<CardBody, { kind: K }>;

/** What kind of idea a post teaches, in the reader's words. */
const IDEA_KIND = { question: "Question", mistake: "Common mistake", debate: "Debate", tip: "Tip" } as const;

/** Post: one tab per platform, the chosen version, the checks it passed and why it was written. */
export function PostBody({
  body,
  cardId,
  editing,
  draft,
  onDraft,
  onPick,
  onRewrite,
  rewriting,
  photos,
}: {
  body: Body<"post">;
  cardId: string;
  editing: boolean;
  draft: string;
  onDraft: (text: string) => void;
  /** Reports the version picked and the one it replaces, so Approve sends what the founder saw and an edit is kept. */
  onPick: (text: string, from: string) => void;
  /** "Rewrite for <platform>" (D4): one paid rewrite for that platform; absent when the card cannot take one. */
  onRewrite?: (platform: Platform) => void;
  /** The platforms whose rewrite is being written now. */
  rewriting?: ReadonlySet<string>;
  /** The founder's own photos under the text (owner, 2026-11-13): an editor while the card waits, else the strip. */
  photos?: ReactNode;
}) {
  const [platform, setPlatform] = useState<Platform>(body.platforms[0]?.platform ?? "x");
  const [version, setVersion] = useState(0);
  const current = body.platforms.find((p) => p.platform === platform) ?? body.platforms[0];
  const versions = current?.versions ?? [];
  const index = Math.min(version, versions.length - 1);
  const text = versions[index] ?? "";
  const tabbed = body.platforms.length > 1;

  function pick(nextPlatform: Platform, nextVersion: number) {
    setPlatform(nextPlatform);
    setVersion(nextVersion);
    const list = body.platforms.find((p) => p.platform === nextPlatform)?.versions ?? [];
    onPick(list[Math.min(nextVersion, list.length - 1)] ?? "", text);
  }

  const length = charCount(editing ? draft : text);
  const limit = current?.limit ?? 0;
  const fold = current?.visibleBeforeMore ?? null;

  if (current?.thread) return <ThreadPosts posts={current.thread} limit={limit || 280} why={body.why} />;

  return (
    <>
      {tabbed ? (
        <Tabs
          label="Platform"
          idBase={`${cardId}-platform`}
          value={platform}
          onChange={(p) => pick(p, 0)}
          items={body.platforms.map((p) => ({ id: p.platform, label: PLATFORM_LABEL[p.platform] }))}
        />
      ) : null}
      {/* Reddit only (2026-12-17, revised 2026-12-18): the community's warning, then the title. On Reddit the title is
          what the feed shows, so the card shows it above the post; the warning sits above both because it changes what
          the founder does with the draft. */}
      {current?.noAi ? (
        <p className="m-0 mb-2 block rounded-sm bg-warning-wash px-3 py-2 text-xs leading-[1.4] font-medium text-warning" data-testid="post-no-ai">
          This community does not allow AI-written posts. Rewrite it in your own words before you post it.
        </p>
      ) : null}
      {current?.title ? (
        <p className="m-0 mb-2 text-[15.5px] leading-[1.35] font-semibold text-foreground" data-testid="post-title">
          {current.title}
        </p>
      ) : null}
      <div id={`${cardId}-platform-panel`} role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `${cardId}-platform-${platform}` : undefined}>
        {editing ? <PostEditor value={draft} fold={fold} onChange={onDraft} /> : <FoldedText text={text} fold={fold} />}
      </div>
      {versions.length > 1 ? <FirstLines cardId={`${cardId}-${platform}`} versions={versions} openings={body.openings} value={index} onChange={(next) => pick(platform, next)} /> : null}
      {/* One quiet row under the post (28/11 redesign): the photo tools on the left; the format, the news it rides and
          the length on the right. The length turns into "n/limit" only when the post is over it; the reasons
          sit behind "Why this post". */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {photos}
        <div className="flex max-w-full min-w-0 flex-auto flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-xs text-muted-foreground empty:hidden max-sm:justify-start">
          {body.from ? (
            <span className="min-w-0 max-w-full [overflow-wrap:anywhere] [&_a]:whitespace-nowrap [&_a]:text-inherit [&_a]:underline [&_a]:underline-offset-2" data-testid="post-from">
              {body.from.topic ? `From: ${body.from.topic}` : "About your business"}
              {body.from.kind ? ` · ${IDEA_KIND[body.from.kind]}` : ""}
              {body.from.url ? (
                <>
                  {" · "}
                  <a href={body.from.url} target="_blank" rel="noopener noreferrer">
                    See the post ↗
                  </a>
                </>
              ) : null}
            </span>
          ) : null}
          {body.format ? (
            <Badge variant="outline" className="text-muted-foreground" title="The format this post is written in" data-testid="post-format">
              {body.format}
            </Badge>
          ) : null}
          {body.news ? (
            <span className="max-w-full min-w-0 truncate [&_a]:text-inherit [&_a]:underline [&_a]:underline-offset-2" data-testid="post-news" title={body.news.why ?? undefined}>
              {body.news.url ? (
                <a href={body.news.url} target="_blank" rel="noopener noreferrer">
                  News: {body.news.name} ↗
                </a>
              ) : (
                <>News: {body.news.name}</>
              )}
            </span>
          ) : null}
          {body.checks.map((check) => (
            <span key={check} className="text-foreground">
              {check}
            </span>
          ))}
          {limit ? (
            <span className={cn("tabular-nums", length > limit && "font-semibold text-primary-text")} data-testid="post-count" title={`${length} of ${limit} characters`}>
              {length > limit ? `${length}/${limit}` : length}
            </span>
          ) : null}
        </div>
      </div>
      {body.why ? (
        <details className="text-xs text-muted-foreground [&>summary]:inline-flex [&>summary]:cursor-pointer [&>summary]:list-none [&>summary]:items-center [&>summary]:gap-1 [&>summary]:after:font-semibold [&>summary]:after:content-['+'] [&[open]>summary]:after:content-['–'] [&>summary::-webkit-details-marker]:hidden [&>summary:focus-visible]:outline-2 [&>summary:focus-visible]:outline-offset-1 [&>summary:focus-visible]:outline-primary [&_p]:mt-1.5 [&_p]:mb-0 [&_p]:text-[13px] [&_p]:leading-normal [&_p]:text-foreground">
          <summary>Why this post</summary>
          <p>{body.why}</p>
        </details>
      ) : null}
      {body.targets && body.targets.length ? <PostTargets targets={body.targets} onRewrite={editing ? undefined : onRewrite} rewriting={rewriting} /> : null}
    </>
  );
}

/**
 * The first lines to pick from (owner, 2026-12-22): one post, up to five ways in, each with the opening it uses. The
 * post above is the one picked. An older card holds different posts, and the same list picks between those.
 */
function FirstLines({ cardId, versions, openings, value, onChange }: { cardId: string; versions: readonly string[]; openings?: readonly string[]; value: number; onChange: (index: number) => void }) {
  const title = sameBody(versions) ? "Pick a first line" : "Pick a version";
  return (
    <div className="flex flex-col gap-1.5 border-t pt-2.5" data-testid="post-first-lines">
      <p id={`${cardId}-first-lines`} className="m-0 text-xs font-medium text-muted-foreground">
        {title}
      </p>
      <RadioGroup value={String(value)} onValueChange={(next) => onChange(Number(next))} aria-labelledby={`${cardId}-first-lines`} className="gap-0.5">
        {versions.map((version, i) => (
          <Label
            key={i}
            htmlFor={`${cardId}-line-${i}`}
            className="flex min-h-9 cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 text-sm leading-snug font-normal hover:bg-accent has-[[data-state=checked]]:bg-accent pointer-coarse:min-h-11"
          >
            <RadioGroupItem id={`${cardId}-line-${i}`} value={String(i)} className="mt-px" />
            <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{firstLineOf(version)}</span>
            {openings?.[i] ? (
              <Badge variant="secondary" className="max-w-[45%] shrink font-normal max-[480px]:hidden">
                <span className="truncate">{openings[i]}</span>
              </Badge>
            ) : null}
          </Label>
        ))}
      </RadioGroup>
    </div>
  );
}

/**
 * Where the core post goes (daily core drafts D3): one line of platforms, then each platform's own rewrite when the
 * founder asked for one (D4). A rewrite goes out on that platform only, after its own schedule card.
 */
function PostTargets({
  targets,
  onRewrite,
  rewriting,
}: {
  targets: NonNullable<Body<"post">["targets"]>;
  onRewrite?: (platform: Platform) => void;
  rewriting?: ReadonlySet<string>;
}) {
  const several = targets.length > 1;
  // One platform with no rewrite: the card's time line already shows its logo (28/11 redesign).
  if (!several && !targets.some((t) => t.variant)) return null;
  return (
    <div className="flex flex-col gap-2.5 border-t pt-2.5" data-testid="post-targets">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="sr-only">{several ? "One post, goes out on" : "Goes out on"}</span>
        <ul className="m-0 flex list-none flex-wrap gap-1 p-0 [&>li]:relative [&>li]:inline-flex [&>li]:size-[30px] [&>li]:items-center [&>li]:justify-center [&>li]:rounded-full [&>li]:border [&>li]:bg-background [&>li]:font-medium [&>li[data-own]]:border-input">
          {targets.map((t) => (
            <li key={t.platform} data-own={t.variant ? "" : undefined} title={`${PLATFORM_LABEL[t.platform]}${t.variant ? ": its own version" : ""}`}>
              {hasLogo(t.platform) ? <PlatformMark platform={t.platform} size={16} /> : PLATFORM_LABEL[t.platform]}
              <span className="sr-only">
                {PLATFORM_LABEL[t.platform]}
                {t.variant ? ", own version" : ""}
              </span>
              {t.variant ? <span className="absolute -top-px -right-px size-2 rounded-full border-2 border-background bg-primary" aria-hidden="true" /> : null}
            </li>
          ))}
        </ul>
      </div>
      {targets.map((t) =>
        t.variant ? (
          <details key={t.platform} className="rounded-lg border bg-background px-2.5 py-2 [&>summary]:flex [&>summary]:cursor-pointer [&>summary]:items-center [&>summary]:gap-1.5 [&>summary]:text-[13px] [&>summary]:font-semibold [&[open]>summary]:mb-1.5 [&>p:last-child]:mt-1.5">
            <summary>
              {hasLogo(t.platform) ? <PlatformMark platform={t.platform} /> : null}
              {PLATFORM_LABEL[t.platform]} gets its own version
            </summary>
            <FoldedText text={t.variant} fold={null} />
            <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">It goes out on {PLATFORM_LABEL[t.platform]} after you approve its time card.</p>
          </details>
        ) : null,
      )}
      {several && onRewrite ? (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-input px-2.5 py-2" role="group" aria-label="Rewrite for one platform">
          <div className="flex flex-wrap gap-1.5 [&_button]:inline-flex [&_button]:min-h-8 [&_button]:cursor-pointer [&_button]:items-center [&_button]:gap-1.5 [&_button]:rounded-lg [&_button]:border [&_button]:border-input [&_button]:bg-transparent [&_button]:px-3 [&_button]:text-[13px] [&_button]:font-medium [&_button]:text-foreground [&_button:hover:not(:disabled)]:bg-background [&_button:disabled]:cursor-progress [&_button:disabled]:text-muted-foreground [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-1 [&_button:focus-visible]:outline-primary">
            <span className="mr-0.5 self-center text-[13px] text-muted-foreground">Rewrite for</span>
            {targets.map((t) => {
              const busy = rewriting?.has(t.platform);
              const label = PLATFORM_LABEL[t.platform];
              return (
                <button key={t.platform} type="button" disabled={busy} onClick={() => onRewrite(t.platform)} aria-label={`${t.variant ? "Rewrite again" : "Rewrite"} for ${label}`}>
                  {hasLogo(t.platform) ? <PlatformMark platform={t.platform} /> : null}
                  {busy ? "Rewriting…" : t.variant ? "Again" : label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** An X thread (P6 W4): one numbered post per row, each with its own length; X shows them in this order. */
function ThreadPosts({
  posts,
  limit,
  why,
  note,
  onCopy,
  platform = "x",
}: {
  posts: string[];
  limit: number;
  /** Whose count the chips show: X weighs links and emojis, Threads counts characters. */
  platform?: "x" | "threads";
  why: string | null;
  /** What the row of posts is: an X thread by default, a Threads chain on a schedule card. */
  note?: string;
  /** Copy and open (no connected account): each post gets its own Copy button, in the order they are posted. */
  onCopy?: (post: string, index: number) => void;
}) {
  return (
    <>
      <ol className="m-0 flex list-none flex-col p-0 [&>li]:grid [&>li]:grid-cols-[24px_1fr_auto] [&>li]:items-start [&>li]:gap-2 [&>li]:py-2.5 [&>li+li]:border-t max-[480px]:[&>li]:grid-cols-[24px_1fr]" aria-label={`Thread of ${posts.length} posts`} data-testid="thread-posts">
        {posts.map((post, i) => {
          // The parts are cut by the platform's own count, so the chip shows that count: X's for an X thread.
          const length = platform === "threads" ? charCount(post) : xLength(post);
          return (
            <li key={i}>
              <span className="pt-[3px] font-mono text-[11px] font-medium text-muted-foreground" aria-hidden="true">
                {i + 1}
              </span>
              <p className="m-0 text-[15.5px] leading-[1.55] whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{post}</p>
              <span className="flex flex-col items-end gap-1.5 max-[480px]:col-start-2 max-[480px]:flex-row max-[480px]:items-center max-[480px]:justify-self-start">
                <Chip tone={length > limit ? "stuck" : "posted"}>
                  {length}/{limit}
                </Chip>
                {onCopy ? (
                  <Button variant="quiet" compact onClick={() => onCopy(post, i)} aria-label={`Copy post ${i + 1}`}>
                    Copy
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">
        <span>{note ?? `${posts.length} posts, posted as one thread on X.`}</span>
        {why ? <span>Why: {why}</span> : null}
      </div>
    </>
  );
}

/** The post as the platform shows it: what is past the "more" cut is set apart, so the hook is judged on its own. */
/**
 * The post, editable where it sits (owner, 2026-12-13: "edit ngay tại chỗ chứ đừng phải hiện ô khác để edit").
 * It used to be a separate field with its own label and border, 96px tall against 299px of text, so clicking Edit hid
 * two thirds of the post behind a scrollbar and moved everything on the card. This takes the post's own type and
 * width and grows to whatever is typed, so nothing moves and nothing is hidden.
 */
function PostEditor({ value, fold, onChange }: { value: string; fold: number | null; onChange: (text: string) => void }) {
  const [typing, setTyping] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Where the click landed, so the caret starts under the pointer instead of at the end. */
  const at = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measured from a zero height, or it only ever grows.
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, typing]);
  useEffect(() => {
    const el = ref.current;
    if (!typing || !el) return;
    el.focus({ preventScroll: true });
    const caret = at.current ?? el.value.length;
    el.setSelectionRange(caret, caret);
    at.current = null;
  }, [typing]);

  // Reading the post keeps the "…more" mark, which an editor cannot draw: it says where the platform cuts, and on
  // LinkedIn that is 140 characters in. Typing swaps in the editor over the same words, in the same type, at the
  // same width, so the only thing that changes is that the caret is now in the text.
  if (!typing) {
    return (
      <div
        className="cursor-text rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
        tabIndex={0}
        role="button"
        aria-label="Edit the post"
        onFocus={() => setTyping(true)}
        onMouseDown={(event) => {
          // The node under the pointer is about to be replaced by the editor. Left to itself the browser then moves
          // focus to the body, which blurs the editor the moment the effect below focuses it, and the post flips
          // straight back to reading. Taking the default away keeps the focus for the textarea.
          event.preventDefault();
          at.current = caretAt(event.clientX, event.clientY);
          setTyping(true);
        }}
      >
        <FoldedText text={value} fold={fold} />
      </div>
    );
  }
  return (
    <textarea
      ref={ref}
      className="m-0 block w-full resize-none overflow-hidden rounded-none border-0 bg-transparent p-0 font-[inherit] text-[15.5px] leading-[1.55] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere] outline-none focus-visible:shadow-[0_2px_0_-1px_var(--line-2)]"
      value={value}
      maxLength={4000}
      rows={1}
      aria-label="The post. Edit it here, then approve."
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => setTyping(false)}
      data-testid="post-editor"
    />
  );
}

/** The character the pointer is over, so a click into the post puts the caret there. Null where the browser cannot say. */
function caretAt(x: number, y: number): number | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offset: number } | null };
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) return position.offset;
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? range.startOffset : null;
}

function FoldedText({ text, fold }: { text: string; fold: number | null }) {
  const chars = Array.from(text);
  if (!fold || chars.length <= fold) return <p className="m-0 text-[15.5px] leading-[1.55] whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{text}</p>;
  // The platform cuts before the word that crosses the limit.
  const space = chars.slice(0, fold + 1).findLastIndex((c) => /\s/.test(c));
  const cut = space > fold / 2 ? space : fold;
  return (
    <p className="m-0 text-[15.5px] leading-[1.55] whitespace-pre-line text-foreground [overflow-wrap:anywhere]">
      {chars.slice(0, cut).join("")}
      <span className="mx-1 inline-block rounded-sm bg-warning-wash px-1.5 align-[1px] text-[11px] font-medium text-warning" data-testid="post-fold" title={`The first ${fold} characters show before “more” on a phone.`}>
        <span aria-hidden="true">…more</span>
        <span className="sr-only"> (on a phone the post is cut here behind “more”) </span>
      </span>
      <span className="text-muted-foreground">{chars.slice(cut).join("")}</span>
    </p>
  );
}

const RULE_LABEL = {
  mention_allowed: "Product mention allowed",
  requires_disclosure: "Say it is yours",
  help_only: "Help only",
  not_verified: "Rules not read: help only",
  skipped: "Skipped",
} as const;

export function ReplyBody({ body }: { body: Body<"reply"> }) {
  return (
    <>
      <p className="font-semibold">
        {body.community} · “{bare(body.threadTitle)}”
      </p>
      {body.quotes.map((quote) => (
        <blockquote key={quote.text} className="m-0 rounded-r-md border-l-2 border-input bg-background px-3 py-2 text-[13px] text-muted-foreground">
          {isTheirWords(quote.from) ? `“${bare(quote.text)}”` : bare(quote.text)} <span className="text-[12.5px] font-normal text-subtle">({quote.from})</span>
        </blockquote>
      ))}
      {body.parts.length > 0 ? (
        <dl className="m-0 grid gap-1.5 text-[11px] text-muted-foreground [&_dd]:m-0 [&_dd]:font-mono [&_dd]:text-[13px] [&_dd]:font-medium [&_dd]:text-foreground" style={{ gridTemplateColumns: `repeat(${Math.min(4, body.parts.length)}, minmax(0, 1fr))` }}>
          {body.parts.map((part) => (
            <div key={part.label}>
              <dt>{part.label}</dt>
              <dd className="font-mono">
                {part.score}/{part.max}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {body.rule && body.rule.kind !== "mention_allowed" && body.rule.kind !== "skipped" ? (
        // Why the draft never names the product (the subreddit's rule, the 1-in-10 mention limit, rules not read), or
        // why it says the product is the founder's in the sentence that names it.
        <p className={cardState(body.rule.kind)} data-testid={body.rule.kind === "help_only" ? "reply-help-only" : `reply-${body.rule.kind.replace("_", "-")}`}>
          <b>{RULE_LABEL[body.rule.kind]}</b>
          <span>{body.rule.text}</span>
        </p>
      ) : null}
      {body.rule?.needs ? (
        <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2" data-testid="reply-needs">
          {body.rule.needs}. Check your account first: a new or low-karma reply is often removed.
        </p>
      ) : null}
      {/* "You post it yourself" is on the card's meta line already. */}
      {body.draft.trim() && !isIdea(body.draft) ? (
        // A drafted reply (2026-11-30): shown as written. Put it in your own words before posting it yourself.
        <>
          <p className="m-0 text-[15.5px] leading-[1.55] whitespace-pre-line text-foreground [overflow-wrap:anywhere]" data-testid="reply-draft" style={{ whiteSpace: "pre-wrap" }}>
            {body.draft}
          </p>
          <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">Put it in your own words before you post it from your own account.</p>
        </>
      ) : body.draft.trim() ? (
        <>
          <IdeaDraft draft={body.draft} compact />
          <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2" data-testid="reply-idea-badge">
            <span className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-amber-100 px-2.5 text-[12px] font-bold text-[var(--sec-idea-ink)] dark:bg-[var(--sec-idea-line)] [&_svg]:size-[13px] [&_svg]:[stroke-width:2.2] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              Write it in your own words
            </span>
          </p>
        </>
      ) : (
        // A card raised before its reply was written (a free scan, or a draft that failed its checks). Nothing writes
        // one now, so the founder replies in their own words and marks it.
        <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2" data-testid="reply-not-written">
          No reply on this card. Reply in your own words and mark it replied.
        </p>
      )}
    </>
  );
}

export function GoalBody({ body }: { body: Body<"goal"> }) {
  return (
    <>
      <p className="text-[17px] font-medium">{body.goal}</p>
      {body.plan.length > 0 ? (
        <ul className="m-0 flex list-none flex-col p-0 text-[13px] [&_li]:flex [&_li]:justify-between [&_li]:gap-3 [&_li]:border-b [&_li]:border-muted [&_li]:py-[7px] [&_li:last-child]:border-b-0 [&_label]:flex [&_label]:cursor-pointer [&_label]:items-start [&_label]:gap-2 [&_input[type=checkbox]]:mt-0.5 [&_input[type=checkbox]]:flex-none [&_li[data-dropped]_label>span]:line-through [&_li[data-dropped]_label>span]:opacity-55">
          {body.plan.map((line) => (
            <li key={line.what}>
              <span>{line.what}</span>
              <span className="text-[12.5px] font-normal text-subtle">{DEPARTMENT_LABEL[line.department]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">
        <span>
          Target: {body.target} {body.metric}
        </span>
        {body.budgetCredits !== null ? <span>Budget {priceLabel(body.budgetCredits)}</span> : null}
      </div>
    </>
  );
}

export function ScriptBody({
  body,
  cardId,
  editing,
  beat,
  draft,
  onDraft,
  onBeat,
}: {
  body: Body<"script">;
  cardId: string;
  editing: boolean;
  /** The beat being edited (index into `body.beats`). */
  beat: number;
  draft: string;
  onDraft: (text: string) => void;
  onBeat: (index: number) => void;
}) {
  return (
    <>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] [&_li]:grid [&_li]:grid-cols-[28px_minmax(0,1fr)] [&_li]:gap-2 [&_b]:font-semibold [&_li[data-editing]]:rounded-lg [&_li[data-editing]]:border [&_li[data-editing]]:bg-background">
        {body.beats.map((line, index) => (
          <li key={index} data-editing={editing && index === beat ? "" : undefined}>
            <b className="font-mono text-xs text-subtle">{String(index + 1).padStart(2, "0")}</b>
            <span>
              <b>“{editing && index === beat ? draft : line.words}”</b> {line.picture}
              {line.motion ? <span className="text-[12.5px] font-normal text-subtle"> Motion: {line.motion}</span> : null}
            </span>
          </li>
        ))}
      </ol>
      {editing ? (
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-end gap-2">
          <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground">
            <label htmlFor={`${cardId}-beat`}>Beat</label>
            <select id={`${cardId}-beat`} className={cn(inputClassName, "h-8")} value={beat} onChange={(event) => onBeat(Number(event.target.value))}>
              {body.beats.map((_, index) => (
                <option key={index} value={index}>
                  {String(index + 1).padStart(2, "0")}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground">
            <label htmlFor={`${cardId}-words`}>What is said in this beat</label>
            <input id={`${cardId}-words`} className={inputClassName} value={draft} maxLength={300} onChange={(event) => onDraft(event.target.value)} />
          </div>
        </div>
      ) : null}
      <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">
        {body.seconds ? <span>{formatSeconds(body.seconds)}</span> : null}
        {body.aspect ? <span>{body.aspect}</span> : null}
        {body.nextPriceCredits !== null ? <span>Whole video: {priceLabel(body.nextPriceCredits)}</span> : null}
      </div>
    </>
  );
}


export function PriceBody({ body, price }: { body: Body<"price">; price: number | null }) {
  return (
    <>
      {body.keyframes.length > 0 ? (
        <ol className="m-0 grid list-none grid-cols-3 gap-1.5 p-0 text-xs [&_li]:flex [&_li]:min-w-0 [&_li]:flex-col [&_li]:gap-1 [&_img]:block [&_img]:aspect-video [&_img]:w-full [&_img]:bg-muted [&_img]:object-cover" aria-label="Contact sheet">
          {body.keyframes.map((frame) => (
            <li key={frame.index}>
              {frame.thumbUrl ? <img src={frame.thumbUrl} alt="" loading="lazy" /> : <span className="block aspect-video w-full bg-muted" aria-hidden="true" />}
              <span className="line-clamp-2">
                <b className="font-mono text-xs text-subtle">{String(frame.index + 1).padStart(2, "0")}</b> {frame.label}
              </span>
              {frame.garbled ? <Chip tone="stuck">Text may be garbled</Chip> : null}
            </li>
          ))}
        </ol>
      ) : (
        <div className="grid grid-cols-4 gap-1 [&>span]:aspect-video [&>span]:bg-border [&>span:nth-child(3n+1)]:bg-muted" aria-hidden="true">
          {Array.from({ length: Math.min(8, Math.max(1, body.shots)) }, (_, index) => (
            <span key={index} />
          ))}
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3 text-[13px] [&_b]:font-mono [&_b]:text-lg [&_b]:font-medium">
        <span className="text-[12.5px] font-normal text-subtle">
          {formatSeconds(body.seconds)}
          {body.readyInMinutes ? ` · ready in about ${body.readyInMinutes} min` : null}
        </span>
        <b className="font-mono">{price === null ? "–" : `${price} cr`}</b>
      </div>
    </>
  );
}

/** `editable`: null when captions may be edited now, else why not. */
type CaptionProps = { cardId: string; editable: string | null; onSaveCaption: SaveCaption };

export function FinishedVideoBody({ body, cardId, editable, onSaveCaption }: { body: Body<"finished_video"> } & CaptionProps) {
  return (
    <>
      <div className="relative grid aspect-video place-items-center overflow-hidden bg-black [&_video]:absolute [&_video]:inset-0 [&_video]:size-full [&_video]:bg-black [&_video]:object-contain">
        {body.previewUrl ? (
          // No poster image exists: the fragment seeks the render to the still the brain picked.
          <video src={`${body.previewUrl}#t=${body.frameAt}`} controls preload="metadata" playsInline />
        ) : (
          <span className="relative grid size-[52px] place-items-center rounded-full bg-background text-foreground" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path d="M8 5l11 7-11 7z" fill="currentColor" />
            </svg>
          </span>
        )}
      </div>
      <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">Approving marks it finished: Shorts can be cut from it</div>
      <CaptionList captions={body.captions} idBase={`${cardId}-captions`} heading="Captions and YouTube text" editable={editable} onSave={onSaveCaption} />
    </>
  );
}

export function ShortsBody({ body, cardId, editable, onSaveCaption }: { body: Body<"shorts_batch"> } & CaptionProps) {
  return (
    <>
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 text-xs [&_li]:flex [&_li]:flex-col [&_li]:gap-1 [&_b]:font-semibold">
        {body.shorts.map((short) => (
          <li key={`${short.start}-${short.end}`}>
            {short.previewUrl ? <video className="aspect-[9/16] w-full bg-black object-cover" src={short.previewUrl} controls preload="metadata" playsInline /> : <span className="aspect-[9/16] w-full bg-black object-cover" aria-hidden="true" />}
            <span>
              <b>
                {formatSeconds(short.start)}–{formatSeconds(short.end)}
              </b>
              <br />
              <span className="text-[12.5px] font-normal text-subtle">Hook: “{short.hook}”</span>
              <br />
              <span>{short.reason}</span>
            </span>
          </li>
        ))}
      </ul>
      {body.shorts.map((short, index) => (
        <CaptionList
          key={`${short.start}-${short.end}`}
          captions={short.captions}
          idBase={`${cardId}-short-${index + 1}`}
          heading={`Captions for short ${index + 1} · “${short.hook}”`}
          editable={editable}
          onSave={onSaveCaption}
        />
      ))}
    </>
  );
}

/**
 * Schedule: what goes out, where and when (in the founder's zone), and the platform's own fields. Changing a field
 * here is a draft: saving it raises a new card, because what was approved must be exactly what posts.
 */
export function ScheduleBody({
  body,
  cardId,
  options,
  onOptions,
  editable,
  onCopyPart,
  onSaveCaption,
}: {
  body: Body<"schedule">;
  cardId: string;
  options: ScheduleOptions;
  onOptions: (options: ScheduleOptions) => void;
  /** Null when the fields may be changed now, else why not. */
  editable: string | null;
  /** Copy and open of a chain: copies one part. */
  onCopyPart?: (post: string, index: number) => void;
  /** A video's caption for this platform, changed on its card before approving (`edit_caption`). */
  onSaveCaption?: SaveCaption;
}) {
  const [copied, setCopied] = useState(false);
  const platform = PLATFORM_LABEL[body.where.platform];
  // A post longer than the platform takes is shown as the parts that go out (`publish/split.ts` cuts both).
  const chain = useMemo(
    () => (!body.preview.videoUrl && !body.preview.title && body.preview.text ? chainFor(body.where.platform, body.preview.text, body.options.as_thread === true) : null),
    [body.preview.videoUrl, body.preview.title, body.preview.text, body.where.platform, body.options.as_thread],
  );
  const tiktok = body.mode === "publish" && body.where.platform === "tiktok" ? body.tiktok : null;
  const aiLabel = body.mode === "publish" && AI_LABEL_PLATFORMS.has(body.where.platform);
  const set = (patch: Partial<ScheduleOptions>) => onOptions({ ...options, ...patch });
  const off = (account: boolean) => (account ? "Turned off for this account in TikTok." : (editable ?? undefined));
  // No connected account for a video: the founder downloads it and copies its caption (owner, 2026-11-13).
  const ownVideo = body.mode === "intent" && !!body.preview.videoUrl;
  const words = [body.preview.title, body.preview.text].filter(Boolean).join("\n\n");
  async function copyWords() {
    try {
      await navigator.clipboard.writeText(words);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <p className="font-semibold">{body.what}</p>
      {body.preview.videoUrl ? (
        <div className="relative grid aspect-[9/16] max-h-[360px] place-items-center overflow-hidden bg-black [&_video]:absolute [&_video]:inset-0 [&_video]:size-full [&_video]:bg-black [&_video]:object-contain">
          <video src={body.preview.videoUrl} controls preload="metadata" playsInline />
        </div>
      ) : null}
      {chain ? (
        <ThreadPosts
          posts={chain}
          platform={body.where.platform === "threads" ? "threads" : "x"}
          limit={body.where.platform === "threads" ? THREADS_LIMIT : X_FREE_LIMIT}
          why={null}
          note={
            body.mode === "publish"
              ? `Longer than one ${platform} post: it goes out as ${chain.length} posts in a row, cut here, every word kept.`
              : `Longer than one ${platform} post: post the first part, then reply to it with each next one.`
          }
          onCopy={body.mode === "intent" ? onCopyPart : undefined}
        />
      ) : body.caption && onSaveCaption ? (
        <CaptionList captions={[body.caption]} idBase={`${cardId}-caption`} heading={`${platform} caption`} editable={editable} onSave={onSaveCaption} />
      ) : body.preview.title || body.preview.text ? (
        <div className="rounded-lg border bg-background px-3 py-2.5 text-sm leading-[1.55] whitespace-pre-wrap text-foreground">
          {body.preview.title ? <b>{body.preview.title}</b> : null}
          {body.preview.title && body.preview.text ? <br /> : null}
          {body.preview.text}
        </div>
      ) : null}
      {body.preview.photos?.length ? <PhotoStrip photos={body.preview.photos} label="The photos that go out with it, in order" /> : null}
      {ownVideo ? (
        <div className="flex flex-wrap justify-end gap-2">
          {body.preview.downloadUrl ? (
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={body.preview.downloadUrl} download data-testid="schedule-download">
              Download video
            </a>
          ) : null}
          {words ? (
            <Button compact variant="secondary" onClick={() => void copyWords()}>
              {copied ? "Caption copied" : "Copy caption"}
            </Button>
          ) : null}
        </div>
      ) : null}
      <dl className="m-0 grid grid-cols-2 gap-2 text-[13px] [&>div]:rounded-lg [&>div]:border [&>div]:bg-background [&>div]:px-3 [&>div]:py-2.5 [&_dt]:text-[11px] [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:font-semibold">
        <div>
          <dt>Where</dt>
          <dd className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere] [&_img]:flex-none [&_img]:rounded-full">
            {body.mode === "publish" ? (
              <>
                {hasLogo(body.where.platform) ? <PlatformMark platform={body.where.platform} size={16} /> : null}
                {body.avatarUrl ? <img src={body.avatarUrl} alt="" width={20} height={20} /> : null}
                <span>
                  {platform} · {body.where.handle}
                </span>
              </>
            ) : (
              <>
                {hasLogo(body.where.platform) ? <PlatformMark platform={body.where.platform} size={16} /> : null}
                <span>{platform} · you post it yourself</span>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>When (your time, {body.timezone})</dt>
          <dd className="font-mono">{formatWhen(body.at, body.timezone)}</dd>
        </div>
      </dl>

      {tiktok ? (
        <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0 [&_legend]:mb-1.5 [&_legend]:p-0 [&_legend]:text-[12.5px] [&_legend]:font-normal [&_legend]:text-subtle">
          <legend>TikTok</legend>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor={`${cardId}-privacy`}>
            Who can see it
            <select
              id={`${cardId}-privacy`}
              className={cn(inputClassName, "h-8")}
              value={options.privacy ?? ""}
              disabled={!!editable}
              title={editable ?? undefined}
              onChange={(event) => set({ privacy: event.target.value || undefined })}
            >
              <option value="">Choose who can see it</option>
              {tiktok.privacyLevels.map((level) => (
                <option key={level} value={level}>
                  {PRIVACY_LABEL[level] ?? level}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-x-[18px] text-[13px]">
            <Toggle checked={!tiktok.commentDisabled && !!options.allow_comment} disabled={tiktok.commentDisabled || !!editable} title={off(tiktok.commentDisabled)} onChange={(on) => set({ allow_comment: on })}>
              Comments
            </Toggle>
            <Toggle checked={!tiktok.duetDisabled && !!options.allow_duet} disabled={tiktok.duetDisabled || !!editable} title={off(tiktok.duetDisabled)} onChange={(on) => set({ allow_duet: on })}>
              Duet
            </Toggle>
            <Toggle checked={!tiktok.stitchDisabled && !!options.allow_stitch} disabled={tiktok.stitchDisabled || !!editable} title={off(tiktok.stitchDisabled)} onChange={(on) => set({ allow_stitch: on })}>
              Stitch
            </Toggle>
          </div>
          <div className="flex flex-col gap-0.5 text-[13px]">
            <Toggle checked={!!options.brand_organic} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ brand_organic: on })}>
              Your brand
            </Toggle>
            <span className="text-xs font-normal text-muted-foreground">Turn it on when the post promotes your own product or business. TikTok labels it “Promotional content”.</span>
          </div>
          <div className="flex flex-col gap-0.5 text-[13px]">
            <Toggle checked={!!options.brand_content} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ brand_content: on })}>
              Branded content
            </Toggle>
            <span className="text-xs font-normal text-muted-foreground">Turn it on when someone paid you or gave you something for it. TikTok labels it “Paid partnership”.</span>
          </div>
        </fieldset>
      ) : null}
      {aiLabel ? (
        <div className="flex flex-col gap-0.5 text-[13px]">
          <Toggle checked={!!options.ai_label} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ ai_label: on })}>
            AI-generated label
          </Toggle>
          <span className="text-xs font-normal text-muted-foreground">Turn it on when the picture was made with AI. {platform} shows the label on the post.</span>
        </div>
      ) : null}

      <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">
        {body.why ? <span>Why this time: {body.why}</span> : null}
        {body.mode === "publish" ? (
          <span>Approve and it posts on your {platform} account at this time.</span>
        ) : (
          <span>
            {ownVideo
              ? "No account connected: download the video, copy the caption and post it from your account."
              : body.state === "no_account"
                ? "No account connected: copy and open. Post it from your account, then tell us here."
                : "No account connected: at this time a card gives you the post to copy and open."}{" "}
            <Link href="/app/settings#settings-connected-accounts">Connect {platform}</Link> to have it posted.
          </span>
        )}
        {tiktok ? (
          <span>
            By posting, you agree to TikTok’s{" "}
            <a href={TIKTOK_MUSIC_TERMS} target="_blank" rel="noopener noreferrer">
              Music Usage Confirmation
            </a>
            .
          </span>
        ) : null}
      </div>
    </>
  );
}

/** What the founder kept doing, per edit mode (`cmo_draft_outcomes.edit_mode`). */
const EDIT_SEEN: Record<string, string> = {
  TOO_SALESY: "You toned down the selling",
  WRONG_VOICE: "You rewrote drafts in your own words",
  INVENTED_CLAIM: "You removed a claim that was not true",
  TOO_LONG: "You cut drafts shorter",
  HOOK_REWRITTEN: "You rewrote the first line",
  CTA_REMOVED: "You cut the closing ask",
  FULL_REWRITE: "You rewrote most of the draft",
};

export function CorrectionBody({
  body,
  editing,
  draft,
  onDraft,
}: {
  body: Body<"correction">;
  editing: boolean;
  draft: string;
  onDraft: (text: string) => void;
}) {
  return (
    <>
      {editing ? (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground">
          <span>The rule, in your words (3 to 200 characters)</span>
          <input className={inputClassName} value={draft} minLength={3} maxLength={200} onChange={(event) => onDraft(event.target.value)} />
        </label>
      ) : (
        <p className="text-base font-medium">“{body.rule}”</p>
      )}
      {body.editMode && EDIT_SEEN[body.editMode] ? (
        <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">
          {EDIT_SEEN[body.editMode]} in {body.times} {body.times === 1 ? "post" : "posts"} these two weeks.
        </p>
      ) : null}
      {body.examples.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs [&_li]:grid [&_li]:grid-cols-[max-content_minmax(0,1fr)] [&_li]:gap-x-2 [&_li]:gap-y-0.5 [&_li]:rounded-lg [&_li]:border [&_li]:bg-background [&_li]:px-2.5 [&_li]:py-1.5" aria-label="Your edits">
          {body.examples.map((edit, index) => (
            <li key={index}>
              <span className="text-[12.5px] font-normal text-subtle">Draft</span>
              <s className="text-[12.5px] font-normal text-subtle">{edit.before}</s>
              <span className="text-[12.5px] font-normal text-subtle">You wrote</span>
              <span>{edit.after}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * The week plan (cmo-review B2.1): one row per calendar item, ticked to keep. Unticking only marks the item; nothing
 * is dropped until the founder approves the week.
 */
export function PlanBody({
  body,
  cardId,
  dropped,
  onToggle,
  editable,
}: {
  body: Body<"plan">;
  cardId: string;
  dropped: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
  /** Why the ticks cannot change now (decided, busy), or null. */
  editable: string | null;
}) {
  const dayLabel = (day: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  return (
    <>
      {body.goal ? <p className="text-[17px] font-medium">{body.goal}</p> : null}
      <ul className="m-0 flex list-none flex-col p-0 text-[13px] [&_li]:flex [&_li]:justify-between [&_li]:gap-3 [&_li]:border-b [&_li]:border-muted [&_li]:py-[7px] [&_li:last-child]:border-b-0 [&_label]:flex [&_label]:cursor-pointer [&_label]:items-start [&_label]:gap-2 [&_input[type=checkbox]]:mt-0.5 [&_input[type=checkbox]]:flex-none [&_li[data-dropped]_label>span]:line-through [&_li[data-dropped]_label>span]:opacity-55" aria-label="This week's plan">
        {body.items.map((item) => {
          const id = `${cardId}-keep-${item.itemId}`;
          return (
            <li key={item.itemId} data-dropped={dropped.has(item.itemId) || undefined}>
              <label htmlFor={id}>
                <input id={id} type="checkbox" checked={!dropped.has(item.itemId)} disabled={editable !== null} onChange={() => onToggle(item.itemId)} />
                <span>
                  <b>{dayLabel(item.day)}</b> {item.idea}
                  {item.reason ? <span className="text-[12.5px] font-normal text-subtle"> · {item.reason}</span> : null}
                </span>
              </label>
              <span className="text-[12.5px] font-normal text-subtle">{item.platform}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
