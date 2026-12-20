
"use client";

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


import { buttonVariants } from "@/components/shadcn/button";
import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";

type Body<K extends CardBody["kind"]> = Extract<CardBody, { kind: K }>;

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
  /** Reports the text on screen, so Approve sends what the founder saw. */
  onPick: (text: string) => void;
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
    onPick(list[Math.min(nextVersion, list.length - 1)] ?? "");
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
      {/* One quiet row under the post (28/11 redesign): the photo tools on the left; the version switch, the news it
          rides and the length on the right. The length turns into "n/limit" only when the post is over it; the reasons
          sit behind "Why this post". */}
      <div className="pcx-bar">
        {photos}
        <div className="pcx-meta">
          {versions.length > 1 ? (
            <button
              type="button"
              className="pcx-ver"
              onClick={() => pick(platform, (index + 1) % versions.length)}
              aria-label={`Next version (${index + 1} of ${versions.length})`}
              title="Next version"
              data-testid="post-next-version"
            >
              <span className="tabular-nums">
                {index + 1}/{versions.length}
              </span>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          ) : null}
          {body.news ? (
            <span className="pcx-news" data-testid="post-news" title={body.news.why ?? undefined}>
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
            <span key={check} className="pcx-check">
              {check}
            </span>
          ))}
          {limit ? (
            <span className={`pcx-count tabular-nums${length > limit ? " is-over" : ""}`} title={`${length} of ${limit} characters`}>
              {length > limit ? `${length}/${limit}` : length}
            </span>
          ) : null}
        </div>
      </div>
      {body.why ? (
        <details className="pcx-why">
          <summary>Why this post</summary>
          <p>{body.why}</p>
        </details>
      ) : null}
      {body.targets && body.targets.length ? <PostTargets targets={body.targets} onRewrite={editing ? undefined : onRewrite} rewriting={rewriting} /> : null}
    </>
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
    <div className="v2-card-targets" data-testid="post-targets">
      <div className="v2-card-goes">
        <span className="v2-visually-hidden">{several ? "One post, goes out on" : "Goes out on"}</span>
        <ul className="pcx-logos">
          {targets.map((t) => (
            <li key={t.platform} data-own={t.variant ? "" : undefined} title={`${PLATFORM_LABEL[t.platform]}${t.variant ? ": its own version" : ""}`}>
              {hasLogo(t.platform) ? <PlatformMark platform={t.platform} size={16} /> : PLATFORM_LABEL[t.platform]}
              <span className="v2-visually-hidden">
                {PLATFORM_LABEL[t.platform]}
                {t.variant ? ", own version" : ""}
              </span>
              {t.variant ? <span className="pcx-own" aria-hidden="true" /> : null}
            </li>
          ))}
        </ul>
      </div>
      {targets.map((t) =>
        t.variant ? (
          <details key={t.platform} className="v2-card-variant">
            <summary>
              {hasLogo(t.platform) ? <PlatformMark platform={t.platform} /> : null}
              {PLATFORM_LABEL[t.platform]} gets its own version
            </summary>
            <FoldedText text={t.variant} fold={null} />
            <p className="v2-card-meta">It goes out on {PLATFORM_LABEL[t.platform]} after you approve its time card.</p>
          </details>
        ) : null,
      )}
      {several && onRewrite ? (
        <div className="v2-card-rewrite" role="group" aria-label="Rewrite for one platform">
          <div className="v2-card-rewrite-row">
            <span className="pcx-rewrite-label">Rewrite for</span>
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
      <ol className="v2-card-thread" aria-label={`Thread of ${posts.length} posts`} data-testid="thread-posts">
        {posts.map((post, i) => {
          // The parts are cut by the platform's own count, so the chip shows that count: X's for an X thread.
          const length = platform === "threads" ? charCount(post) : xLength(post);
          return (
            <li key={i}>
              <span className="v2-card-thread-n" aria-hidden="true">
                {i + 1}
              </span>
              <p className="v2-card-text">{post}</p>
              <span className="v2-card-thread-side">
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
      <div className="v2-card-meta">
        <span>{note ?? `${posts.length} posts, posted as one thread on X.`}</span>
        {why ? <span>Why: {why}</span> : null}
      </div>
    </>
  );
}

/** The post as the platform shows it: what is past the "more" cut is set apart, so the hook is judged on its own. */
/**
 * The post, editable where it sits (owner, 2026-12-13: "edit ngay tại chỗ chứ đừng phải hiện ô khác để edit").
 * It used to be a `v2-field` with its own label and border, 96px tall against 299px of text, so clicking Edit hid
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
        className="pcx-read"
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
      className="v2-card-text pcx-edit"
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
  if (!fold || chars.length <= fold) return <p className="v2-card-text">{text}</p>;
  // The platform cuts before the word that crosses the limit.
  const space = chars.slice(0, fold + 1).findLastIndex((c) => /\s/.test(c));
  const cut = space > fold / 2 ? space : fold;
  return (
    <p className="v2-card-text">
      {chars.slice(0, cut).join("")}
      <span className="v2-card-fold" title={`The first ${fold} characters show before “more” on a phone.`}>
        <span aria-hidden="true">…more</span>
        <span className="v2-visually-hidden"> (on a phone the post is cut here behind “more”) </span>
      </span>
      <span className="v2-card-after-fold">{chars.slice(cut).join("")}</span>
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
      <p className="v2-card-strong">
        {body.community} · “{bare(body.threadTitle)}”
      </p>
      {body.quotes.map((quote) => (
        <blockquote key={quote.text} className="v2-card-quote">
          {isTheirWords(quote.from) ? `“${bare(quote.text)}”` : bare(quote.text)} <span className="v2-muted">({quote.from})</span>
        </blockquote>
      ))}
      {body.parts.length > 0 ? (
        <dl className="v2-card-scores" style={{ gridTemplateColumns: `repeat(${Math.min(4, body.parts.length)}, minmax(0, 1fr))` }}>
          {body.parts.map((part) => (
            <div key={part.label}>
              <dt>{part.label}</dt>
              <dd className="v2-num">
                {part.score}/{part.max}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {body.rule && body.rule.kind !== "mention_allowed" && body.rule.kind !== "skipped" ? (
        // Why the draft never names the product (the subreddit's rule, the 1-in-10 mention limit, rules not read), or
        // why it says the product is the founder's in the sentence that names it.
        <p className={`v2-card-state is-${body.rule.kind}`} data-testid={body.rule.kind === "help_only" ? "reply-help-only" : `reply-${body.rule.kind.replace("_", "-")}`}>
          <b>{RULE_LABEL[body.rule.kind]}</b>
          <span>{body.rule.text}</span>
        </p>
      ) : null}
      {body.rule?.needs ? (
        <p className="v2-card-meta" data-testid="reply-needs">
          {body.rule.needs}. Check your account first: a new or low-karma reply is often removed.
        </p>
      ) : null}
      {/* "You post it yourself" is on the card's meta line already. */}
      {body.draft.trim() && !isIdea(body.draft) ? (
        // A drafted reply (2026-11-30): shown as written. Put it in your own words before posting it yourself.
        <>
          <p className="v2-card-text" data-testid="reply-draft" style={{ whiteSpace: "pre-wrap" }}>
            {body.draft}
          </p>
          <p className="v2-card-meta">Put it in your own words before you post it from your own account.</p>
        </>
      ) : body.draft.trim() ? (
        <>
          <IdeaDraft draft={body.draft} compact />
          <p className="v2-card-meta" data-testid="reply-idea-badge">
            <span className="idea-badge">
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
        <p className="v2-card-meta" data-testid="reply-not-written">
          No reply on this card. Reply in your own words and mark it replied.
        </p>
      )}
    </>
  );
}

export function GoalBody({ body }: { body: Body<"goal"> }) {
  return (
    <>
      <p className="v2-card-goal">{body.goal}</p>
      {body.plan.length > 0 ? (
        <ul className="v2-card-plan">
          {body.plan.map((line) => (
            <li key={line.what}>
              <span>{line.what}</span>
              <span className="v2-muted">{DEPARTMENT_LABEL[line.department]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="v2-card-meta">
        <span>
          Target: {body.target} {body.metric}
        </span>
        {body.budgetCredits !== null ? <span>Budget {body.budgetCredits} credits</span> : null}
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
      <ol className="v2-card-beats">
        {body.beats.map((line, index) => (
          <li key={index} data-editing={editing && index === beat ? "" : undefined}>
            <b className="v2-card-beat-n">{String(index + 1).padStart(2, "0")}</b>
            <span>
              <b>“{editing && index === beat ? draft : line.words}”</b> {line.picture}
              {line.motion ? <span className="v2-muted"> Motion: {line.motion}</span> : null}
            </span>
          </li>
        ))}
      </ol>
      {editing ? (
        <div className="v2-card-beat-edit">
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
      <div className="v2-card-meta">
        {body.seconds ? <span>{formatSeconds(body.seconds)}</span> : null}
        {body.aspect ? <span>{body.aspect}</span> : null}
        {body.nextPriceCredits !== null ? <span>Whole video: {body.nextPriceCredits} credits</span> : null}
      </div>
    </>
  );
}


export function PriceBody({ body, price }: { body: Body<"price">; price: number | null }) {
  return (
    <>
      {body.keyframes.length > 0 ? (
        <ol className="v2-card-sheet" aria-label="Contact sheet">
          {body.keyframes.map((frame) => (
            <li key={frame.index}>
              {frame.thumbUrl ? <img src={frame.thumbUrl} alt="" loading="lazy" /> : <span className="v2-card-sheet-empty" aria-hidden="true" />}
              <span className="v2-card-sheet-label">
                <b className="v2-card-beat-n">{String(frame.index + 1).padStart(2, "0")}</b> {frame.label}
              </span>
              {frame.garbled ? <Chip tone="stuck">Text may be garbled</Chip> : null}
            </li>
          ))}
        </ol>
      ) : (
        <div className="v2-card-frames" aria-hidden="true">
          {Array.from({ length: Math.min(8, Math.max(1, body.shots)) }, (_, index) => (
            <span key={index} className={index % 3 === 0 ? "is-light" : undefined} />
          ))}
        </div>
      )}
      <div className="v2-card-price">
        <span className="v2-muted">
          {formatSeconds(body.seconds)}
          {body.readyInMinutes ? ` · ready in about ${body.readyInMinutes} min` : null}
        </span>
        <b className="v2-num">{price === null ? "–" : `${price} cr`}</b>
      </div>
    </>
  );
}

/** `editable`: null when captions may be edited now, else why not. */
type CaptionProps = { cardId: string; editable: string | null; onSaveCaption: SaveCaption };

export function FinishedVideoBody({ body, cardId, editable, onSaveCaption }: { body: Body<"finished_video"> } & CaptionProps) {
  return (
    <>
      <div className="v2-card-player">
        {body.previewUrl ? (
          // No poster image exists: the fragment seeks the render to the still the brain picked.
          <video src={`${body.previewUrl}#t=${body.frameAt}`} controls preload="metadata" playsInline />
        ) : (
          <span className="v2-card-play" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path d="M8 5l11 7-11 7z" fill="currentColor" />
            </svg>
          </span>
        )}
      </div>
      <div className="v2-card-meta">Approving marks it finished: Shorts can be cut from it</div>
      <CaptionList captions={body.captions} idBase={`${cardId}-captions`} heading="Captions and YouTube text" editable={editable} onSave={onSaveCaption} />
    </>
  );
}

export function ShortsBody({ body, cardId, editable, onSaveCaption }: { body: Body<"shorts_batch"> } & CaptionProps) {
  return (
    <>
      <ul className="v2-card-shorts">
        {body.shorts.map((short) => (
          <li key={`${short.start}-${short.end}`}>
            {short.previewUrl ? <video className="v2-card-poster" src={short.previewUrl} controls preload="metadata" playsInline /> : <span className="v2-card-poster" aria-hidden="true" />}
            <span>
              <b>
                {formatSeconds(short.start)}–{formatSeconds(short.end)}
              </b>
              <br />
              <span className="v2-muted">Hook: “{short.hook}”</span>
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
      <p className="v2-card-strong">{body.what}</p>
      {body.preview.videoUrl ? (
        <div className="v2-card-player is-tall">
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
        <div className="v2-card-draft">
          {body.preview.title ? <b>{body.preview.title}</b> : null}
          {body.preview.title && body.preview.text ? <br /> : null}
          {body.preview.text}
        </div>
      ) : null}
      {body.preview.photos?.length ? <PhotoStrip photos={body.preview.photos} label="The photos that go out with it, in order" /> : null}
      {ownVideo ? (
        <div className="v2-actions">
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
      <dl className="v2-card-facts">
        <div>
          <dt>Where</dt>
          <dd className="v2-card-account">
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
          <dd className="v2-num">{formatWhen(body.at, body.timezone)}</dd>
        </div>
      </dl>

      {tiktok ? (
        <fieldset className="v2-card-options">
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
          <div className="v2-card-toggles">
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
          <div className="v2-card-option">
            <Toggle checked={!!options.brand_organic} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ brand_organic: on })}>
              Your brand
            </Toggle>
            <span className="text-xs font-normal text-muted-foreground">Turn it on when the post promotes your own product or business. TikTok labels it “Promotional content”.</span>
          </div>
          <div className="v2-card-option">
            <Toggle checked={!!options.brand_content} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ brand_content: on })}>
              Branded content
            </Toggle>
            <span className="text-xs font-normal text-muted-foreground">Turn it on when someone paid you or gave you something for it. TikTok labels it “Paid partnership”.</span>
          </div>
        </fieldset>
      ) : null}
      {aiLabel ? (
        <div className="v2-card-option">
          <Toggle checked={!!options.ai_label} disabled={!!editable} title={editable ?? undefined} onChange={(on) => set({ ai_label: on })}>
            AI-generated label
          </Toggle>
          <span className="text-xs font-normal text-muted-foreground">Turn it on when the picture was made with AI. {platform} shows the label on the post.</span>
        </div>
      ) : null}

      <div className="v2-card-meta">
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
        <p className="v2-card-rule">“{body.rule}”</p>
      )}
      {body.editMode && EDIT_SEEN[body.editMode] ? (
        <p className="v2-card-meta">
          {EDIT_SEEN[body.editMode]} in {body.times} {body.times === 1 ? "post" : "posts"} these two weeks.
        </p>
      ) : null}
      {body.examples.length > 0 ? (
        <ul className="v2-card-edits" aria-label="Your edits">
          {body.examples.map((edit, index) => (
            <li key={index}>
              <span className="v2-card-edit-label">Draft</span>
              <s className="v2-muted">{edit.before}</s>
              <span className="v2-card-edit-label">You wrote</span>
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
      {body.goal ? <p className="v2-card-goal">{body.goal}</p> : null}
      <ul className="v2-card-plan" aria-label="This week's plan">
        {body.items.map((item) => {
          const id = `${cardId}-keep-${item.itemId}`;
          return (
            <li key={item.itemId} data-dropped={dropped.has(item.itemId) || undefined}>
              <label htmlFor={id}>
                <input id={id} type="checkbox" checked={!dropped.has(item.itemId)} disabled={editable !== null} onChange={() => onToggle(item.itemId)} />
                <span>
                  <b>{dayLabel(item.day)}</b> {item.idea}
                  {item.reason ? <span className="v2-muted"> · {item.reason}</span> : null}
                </span>
              </label>
              <span className="v2-muted">{item.platform}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
