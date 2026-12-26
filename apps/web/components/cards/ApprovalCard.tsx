"use client";

/**
 * One approval card (Cards.dc.html): head = department · kind, body = the thing itself, foot = price, account, time,
 * then exactly one filled button that does what the head names. Renders the `ApprovalCard` contract
 * (`lib/screens/approval-card.ts`) in the Dashboard queue (collapsible) and on `/app/inbox/[id]`.
 */

import { priceLabel } from "@/lib/billing/credits";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useShellState } from "@/components/shell-v2/ShellState";
import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Button, ButtonLink } from "@/components/ui";
import { intentFor } from "@/lib/departments/publish/intent";
import { chainFor } from "@/lib/departments/publish/split";
import { isPublishPlatform } from "@/lib/departments/publish/types";
import { swapFirstLine } from "@/lib/screens/first-line";
import { PRIMARY_ACTION, type ApprovalCard as Card, type Caption, type ScheduleOptions } from "@/lib/screens/approval-card";
import { PLATFORM_LABEL } from "@/lib/screens/common";

import {
  CorrectionBody,
  FinishedVideoBody,
  GoalBody,
  PlanBody,
  PostBody,
  PriceBody,
  ReplyBody,
  ScheduleBody,
  ScriptBody,
  ShortsBody,
} from "./bodies";
import { useConnectedPlatforms } from "./connected";
import { blockedReason, editCaption, type Decision } from "./decide";
import { NUMERAL, autoLabel, cardHead, headNote, type DraftReason } from "./labels";
import { ReasonChips } from "./ReasonChips";
import { approveBlocked, formatWhen, fromLocalInput, sameOptions, savedOptions, toLocalInput } from "./schedule";
import { PhotoStrip, PostPhotos } from "./post-photos";
import { PlatformMark, hasLogo } from "@/components/today/platform-logos";


import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { cardState } from "./card-classes";

export type DecideHandler = (card: Card, decision: Decision) => Promise<boolean>;

type Variant = "primary" | "secondary" | "quiet";
type Action =
  | {
      label: string;
      variant: Variant;
      run: () => void;
      disabled?: string;
      /** Set on declines: checked on its own. */
      declines?: boolean;
      /** The decision this button sends, when a card's problem allows some actions and not others. */
      checks?: Decision["action"];
    }
  | { label: string; variant: Variant; href: string };

const STATE_LABEL = { failed: "Failed", missed: "Missed", no_account: "Copy and open", unconfirmed: "Not confirmed" } as const;

const PROBLEM_LABEL = { expired: "Expired", decided_elsewhere: "Decided", needs_credits: "Credits", failed: "Failed" } as const;

/** The decline action of each kind: its label and the decision it sends with the optional reason. */
const DECLINE: Partial<Record<Card["kind"], { label: string; action: "skip" | "dismissed" | "reject" | "cancel" | "send_back" }>> = {
  post: { label: "Skip", action: "skip" },
  reply: { label: "Not a fit", action: "dismissed" },
  goal: { label: "Reject", action: "reject" },
  script: { label: "Cancel", action: "cancel" },
  price: { label: "Cancel", action: "cancel" },
  finished_video: { label: "Send back", action: "send_back" },
  shorts_batch: { label: "Send back", action: "send_back" },
  correction: { label: "Dismiss", action: "reject" },
  schedule: { label: "Cancel", action: "cancel" },
  plan: { label: "Skip", action: "skip" },
};

/** What an edited approve can say it fixed: the chips that are edit labels (cmo-review-3 2.1). */
const FIX_REASONS: readonly DraftReason[] = ["TOO_SALESY", "WRONG_VOICE", "INVENTED_CLAIM", "TOO_LONG", "HOOK_REWRITTEN"];

function firstText(card: Card): string {
  if (card.body.kind === "post") return card.body.platforms[0]?.versions[0] ?? "";
  if (card.body.kind === "correction") return card.body.rule;
  return "";
}

/**
 * The time a post card approves with its words (cmo-review-3 1.2): "Goes out Tue 11 Nov, 09:00 on X (@handle)", or,
 * with no account, "Opens X to post at …". A time already past says that approving asks for a new one.
 */
export function postWhen(proposed: NonNullable<Extract<Card["body"], { kind: "post" }>["proposed"]>, now = Date.now()): string {
  const when = formatWhen(proposed.at, proposed.timezone);
  const where = PLATFORM_LABEL[proposed.platform];
  if (new Date(proposed.at).getTime() <= now) return `Its time (${when}) has passed. The next free time shows here within the hour, or change it now.`;
  return proposed.mode === "publish"
    ? `Goes out ${when} on ${where}${proposed.handle ? ` (${proposed.handle})` : ""}, your time.`
    // No account: nothing is scheduled until one is connected (20270206040000, 20270206090000).
    : `No ${where} account is connected, so nothing goes out at ${when}. Connect ${where} in Settings and it is scheduled, or post it yourself.`;
}

/**
 * A post card's time as one line at its top (28/11 redesign): the platform's logo, the account and the time. The full
 * sentence stays as its tooltip; a time that has passed, or a post with no account, keeps the sentence itself.
 */
function PostWhen({ proposed }: { proposed: NonNullable<Extract<Card["body"], { kind: "post" }>["proposed"]> }) {
  const sentence = postWhen(proposed);
  if (proposed.mode !== "publish" || new Date(proposed.at).getTime() <= Date.now()) {
    return (
      <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2" data-testid="post-when">
        {sentence}
      </p>
    );
  }
  const handle = proposed.handle ? (proposed.handle.startsWith("@") ? proposed.handle : `@${proposed.handle}`) : null;
  return (
    <p className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground" data-testid="post-when" title={sentence}>
      {hasLogo(proposed.platform) ? <PlatformMark platform={proposed.platform} size={16} /> : null}
      <span className="sr-only">Goes out on {PLATFORM_LABEL[proposed.platform]}</span>
      {handle ? <span className="font-semibold text-foreground">{handle}</span> : null}
      <span className="ml-auto inline-flex items-center gap-1 tabular-nums">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        {formatWhen(proposed.at, proposed.timezone)}
      </span>
    </p>
  );
}

function decidedNote(card: Card): string | null {
  if (card.status === "waiting" || card.problem) return null;
  return card.status === "skipped" || card.status === "cancelled" ? "You set this card aside." : "You decided this card.";
}

/** How long a rewrite may take before its button is offered again (the run itself is one model call). */
const REWRITE_WAIT_MS = 120_000;

export function ApprovalCard({
  card: given,
  sample,
  onDecide,
  open = true,
  onToggle,
  headingLevel = "h3",
  framed = false,
}: {
  card: Card;
  /** Fixture card (outside production only): decisions change this screen and nothing else. */
  sample: boolean;
  onDecide: DecideHandler;
  /** Queue only: whether the body shows. */
  open?: boolean;
  /** Queue only: makes the head a toggle. */
  onToggle?: () => void;
  headingLevel?: "h2" | "h3";
  /** A card standing on its own (the queue, its own page) draws its box; opened inside a row or a drawer it has none. */
  framed?: boolean;
}) {
  const { toast } = useShellState();
  // A saved caption changes the card in place (new hash); a newer card from the parent replaces it.
  const [changed, setChanged] = useState<{ from: Card; card: Card } | null>(null);
  const card = changed && changed.from === given ? changed.card : given;
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [declining, setDeclining] = useState(false);
  /** Script card: the beat being edited. */
  const [beat, setBeat] = useState(0);
  const [reason, setReason] = useState("");
  /** Post card (cmo-review-3 2.1): the chip picked on Skip, and the one picked as "What did you fix?" on an edit. */
  const [reasonCode, setReasonCode] = useState<DraftReason | null>(null);
  const [fixCode, setFixCode] = useState<DraftReason | null>(null);
  /** Schedule card: the platform's fields as the founder is changing them, and the change-time picker. */
  const [options, setOptions] = useState<ScheduleOptions>(() => (card.body.kind === "schedule" ? card.body.options : {}));
  const [moving, setMoving] = useState(false);
  const [newTime, setNewTime] = useState("");
  // A list keeps this component when the same post comes back as a new card (`cardKey`): the decision made on the card
  // before it is over, so its buttons and its time picker start again.
  useEffect(() => {
    setBusy(false);
    setMoving(false);
  }, [given.id]);
  const [shown, setShown] = useState(() => firstText(card));
  const [draft, setDraft] = useState(() => firstText(card));
  /** Week plan card: the items the founder unticked. */
  const [dropped, setDropped] = useState<ReadonlySet<string>>(() => new Set());
  const beats = card.body.kind === "script" ? card.body.beats : [];

  const blocked = blockedReason(card, sample);
  const captionsBlocked = blocked ?? (busy ? "Wait for the decision to finish." : null);
  const Heading = headingLevel;
  const head = cardHead(card);
  const numeral = NUMERAL[card.department];
  const note = headNote(card);
  const bodyId = `card-${card.id}-body`;
  const decline = DECLINE[card.kind];

  async function run(decision: Decision): Promise<boolean> {
    if (busy || blockedReason(card, sample, decision.action)) return false;
    setBusy(true);
    const ok = await onDecide(card, decision);
    // A decided card leaves the queue and unmounts; only a refused one comes back to edit.
    if (!ok) setBusy(false);
    return ok;
  }

  // A post draft whose platform has no connected account offers copy and open and "I posted it" right away (S2.6).
  const connected = useConnectedPlatforms(sample || card.body.kind !== "post");
  const postPlatform = card.body.kind === "post" ? card.body.platforms[0]?.platform : undefined;
  const postYourself =
    card.body.kind === "post" && connected !== null && postPlatform !== undefined && !connected.has(postPlatform) && !card.body.platforms.some((p) => p.thread);
  /**
   * A waiting post draft is editable the whole time (owner, 2026-12-13): the words on the card are the words that
   * go out, so there is no Edit button to press first and no second box to press it into. Every other kind keeps
   * its own edit mode, where editing means something different (a beat, a rule).
   */
  const postEditing = card.body.kind === "post" && card.status === "waiting";
  const postText = () => (postEditing || editing ? draft.trim() : shown);

  // "Rewrite for <platform>" (D4): the price is on the button and held before the model runs (`repurpose_post`).
  const [rewriting, setRewriting] = useState<ReadonlySet<string>>(new Set());
  const postItem = card.body.kind === "post" ? card.body.itemId : undefined;
  const canRewrite = card.body.kind === "post" && card.status === "waiting" && !!postItem && !card.body.platforms.some((p) => p.thread);
  const doneRewriting = (platform: string) =>
    setRewriting((now) => {
      const next = new Set(now);
      next.delete(platform);
      return next;
    });
  // The rewrite lands as a newer version of this card: the button is free again, to rewrite once more.
  useEffect(() => setRewriting(new Set()), [given]);
  async function rewrite(platform: string) {
    if (sample) return toast("Sample card: nothing was rewritten or charged.");
    if (!postItem || rewriting.has(platform)) return;
    setRewriting((now) => new Set(now).add(platform));
    try {
      await api(`/cmo/items/${encodeURIComponent(postItem)}/repurpose`, jsonBody({ platform }));
      toast(`Rewriting it for ${PLATFORM_LABEL[platform as keyof typeof PLATFORM_LABEL] ?? platform}. It shows on this card in about a minute.`);
      // A rewrite that fails its checks changes nothing here (its credit comes back): the button must not stay stuck.
      window.setTimeout(() => doneRewriting(platform), REWRITE_WAIT_MS);
    } catch (error) {
      doneRewriting(platform);
      toast(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
    }
  }

  /**
   * `parts` is how many posts the words go out in. A composer takes one post, so a chain opens with its first part
   * only: the toast has to say so, or the founder posts a third of what they approved and believes it all went.
   */
  async function copyAndOpenText(platform: string, text: string, parts = 1) {
    const target = isPublishPlatform(platform) ? intentFor(platform, text) : null;
    if (!target) return;
    const copied = target.copy ? (navigator.clipboard ? navigator.clipboard.writeText(text).then(() => true, () => false) : Promise.resolve(false)) : Promise.resolve(true);
    const tab = window.open(target.url, "_blank", "noopener,noreferrer");
    if (!(await copied)) toast("Copy did not work here. Select the post and copy it yourself.");
    else if (tab === null && !target.copy) toast("Your browser blocked the new tab. Open the platform yourself and post it from your account.");
    // The parts are listed with their own Copy buttons on the schedule card; the post card shows the words whole, so
    // this says what happens without naming a button that is not on every card.
    else if (parts > 1) toast(`Post 1 of ${parts}: your words are longer than one ${PLATFORM_LABEL[platform as keyof typeof PLATFORM_LABEL] ?? platform} post. Send this, then the rest as replies.`);
    else toast("Post it from your account, then tell us here.");
  }

  /**
   * The copy-and-open moment of a post with no connected account (P4 F9): X and Threads open their composer with the
   * words in it, LinkedIn's text is copied first. The tab opens and the text is copied inside the click (later ones
   * are blocked); the founder then says "I posted it". A sample card opens nothing and copies nothing.
   */
  async function copyAndOpen(body: Extract<Card["body"], { kind: "schedule" }>) {
    if (sample) return toast("Sample card: nothing was copied or opened.");
    // A chain opens with its first part in the composer; the card's Copy buttons give the rest. The same chain the
    // card shows (`bodies.tsx`), so the toast's count matches the parts under it.
    const text = body.preview.text ?? "";
    const chain = chainFor(body.where.platform, text, body.options.as_thread === true);
    return copyAndOpenText(body.where.platform, chain?.[0] ?? text, chain?.length ?? 1);
  }

  async function copyPart(post: string, index: number) {
    if (sample) return toast("Sample card: nothing was copied.");
    const ok = navigator.clipboard ? await navigator.clipboard.writeText(post).then(() => true, () => false) : false;
    toast(ok ? `Post ${index + 1} copied.` : "Copy did not work here. Select the post and copy it yourself.");
  }





  async function saveCaption(caption: Caption): Promise<boolean> {
    try {
      const next = await editCaption(card, caption, sample);
      setChanged({ from: given, card: next });
      toast(sample ? "Caption saved (sample, nothing was sent)." : "Caption saved. Approve the card when the words are right.");
      return true;
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
      return false;
    }
  }

  function approve() {
    // The first version is what the card's hash covers as is; any other text is sent as the founder's edit.
    if (card.kind === "post") {
      const text = postEditing || editing ? draft.trim() : shown;
      // The chip goes only with words the founder changed; picking another version as written is not an edit.
      const fixed = text !== shown.trim() && fixCode && FIX_REASONS.includes(fixCode) ? fixCode : undefined;
      // Compared trimmed, because the words are always trimmed now that the post is the editor: a card whose version
      // ends in a newline would otherwise approve as an edit of itself, and go out as "edited" having changed nothing.
      const edited = text !== firstText(card).trim();
      return run({ action: "approve", text: edited ? text : undefined, ...(fixed ? { reasonCode: fixed } : {}) });
    }
    if (card.kind === "correction" && editing) return run({ action: "edit", text: draft.trim() });
    if (card.kind === "script" && editing) {
      const words = draft.trim();
      // An unchanged beat approves the script as the card's hash covers it.
      return run(words && words !== beats[beat]?.words ? { action: "edit", beat, text: words } : { action: "approve" });
    }
    if (card.kind === "plan") return run({ action: "approve", ...(dropped.size ? { drop: [...dropped] } : {}) });
    return run({ action: "approve" });
  }

  const editAction = (label = "Edit"): Action => ({
    label: editing ? "Stop editing" : label,
    variant: "secondary",
    run: () => {
      if (!editing) setDraft(card.kind === "post" ? shown : card.body.kind === "correction" ? card.body.rule : card.body.kind === "script" ? (beats[beat]?.words ?? "") : draft);
      setEditing((was) => !was);
    },
  });
  const declineAction: Action[] = decline ? [{ label: decline.label, variant: "quiet", run: () => setDeclining(true), declines: true }] : [];
  const declineBlocked = decline ? blockedReason(card, sample, decline.action) : blocked;
  const blockedFor = (action: Extract<Action, { run: () => void }>) =>
    action.declines ? declineBlocked : action.checks ? blockedReason(card, sample, action.checks) : blocked;
  const primary = (label = PRIMARY_ACTION[card.kind]): Action => ({ label, variant: "primary", run: approve });
  const proposed = card.body.kind === "post" ? card.body.proposed : undefined;
  const postChangeTime: Action | null = proposed
    ? {
        label: "Change time",
        variant: "quiet",
        checks: "change_time",
        run: () => {
          setNewTime(toLocalInput(proposed.at, proposed.timezone));
          setMoving(true);
        },
      }
    : null;

  const actions: Action[] = (() => {
    switch (card.body.kind) {
      case "post":
        // A thread (P6 W4) is approved as written: one edited post would no longer match the thread it opens.
        if (card.body.platforms.some((p) => p.thread)) return [primary("Approve thread"), ...(postChangeTime ? [postChangeTime] : []), ...declineAction];
        if (postYourself && postPlatform && isPublishPlatform(postPlatform)) {
          const target = intentFor(postPlatform, postText());
          // Words longer than the platform takes go out as a chain (Threads, 500). The composer gets the first part,
          // never the whole post: pasted whole it is cut, and the founder posts a fraction believing it all went.
          const postChain = () => chainFor(postPlatform, postText());
          // Approve leads (owner, 2026-11-11: it was a quiet link after four buttons, and nobody found it). Posting it
          // right now by hand stays one click away, as the second and third buttons.
          return [
            // No account to post to, so approving schedules nothing yet: connecting the platform does
            // (`social_account_save`, 20270206090000). "and schedule" / "for this time" would promise a post that waits.
            { label: "Approve", variant: "primary", run: approve },
            // X and Threads open their composer with the words in it; LinkedIn's label already says it copies.
            ...(target
              ? [{
                  label: target.label,
                  variant: "secondary" as const,
                  run: () => {
                    const chain = postChain();
                    return void copyAndOpenText(postPlatform, chain?.[0] ?? postText(), chain?.length ?? 1);
                  },
                }]
              : []),
            {
              label: "I posted it",
              variant: "secondary" as const,
              run: () => {
                const text = postText();
                void run({ action: "posted_self", text: text !== firstText(card).trim() ? text : undefined });
              },
            },
            ...(postEditing ? [] : [editAction()]),
            ...(postChangeTime ? [postChangeTime] : []),
            ...declineAction,
          ];
        }
        // No Edit button while the post itself is the editor: "Approve" sends whatever is on the card.
        return [primary("Approve"), ...(postEditing ? [] : [editAction()]), ...(postChangeTime ? [postChangeTime] : []), ...declineAction];
      case "reply":
        // Only a card left waiting from before the Sales scan was deleted (2026-12-18). There is nowhere to edit it
        // now, so the founder copies the words off the card, replies in their own account, and marks it.
        return [{ label: "I replied", variant: "primary", run: () => run({ action: "replied" }) }, ...declineAction];
      case "goal":
        return [primary(), { label: "Edit plan", variant: "secondary", href: "/app?doc=plan" }, ...declineAction];
      case "script":
        return [primary(editing ? "Approve edit" : PRIMARY_ACTION.script), editAction("Edit a beat"), ...declineAction];
      case "price":
        // No keyframe redo from a card: the contact sheet went with the two-card /video (2026-11-06); `redo_keyframe` does it
        // in the editor, and Studio fails a step decided "redo" (`studio-orders.ts`).
        return [primary(), ...declineAction];
      case "finished_video":
        return [primary(), { label: "Open in editor", variant: "secondary", href: `/app/editor/${encodeURIComponent(card.body.clipId)}` }, ...declineAction];
      case "shorts_batch":
        return [primary(), ...declineAction];
      case "schedule": {
        const body = card.body;
        const changeTime: Action = {
          label: "Change time",
          variant: "secondary",
          checks: "change_time",
          run: () => {
            setNewTime(toLocalInput(body.at, body.timezone));
            setMoving(true);
          },
        };
        if (body.state === "no_account") {
          const target = isPublishPlatform(body.where.platform) ? intentFor(body.where.platform, body.preview.text ?? "") : null;
          return [
            ...(target ? [{ label: target.label, variant: "primary" as const, run: () => void copyAndOpen(body) }] : []),
            { label: "I posted it", variant: target ? ("secondary" as const) : ("primary" as const), checks: "posted", run: () => void run({ action: "posted" }) },
            ...declineAction,
          ];
        }
        // Zernio took it and never confirmed it: it may be live, so the founder checks. No Retry: it could post twice.
        if (body.state === "unconfirmed")
          return [{ label: "It went out", variant: "primary", checks: "posted", run: () => void run({ action: "posted" }) }, changeTime, ...declineAction];
        // A failed post keeps its card open with the reason while its window lasts (A1); Retry posts it now.
        // A free X account refused a long post: Retry would fail the same way, so the card offers the thread instead.
        if (body.state === "failed" && body.canThread && !body.options.as_thread)
          return [
            { label: "Post as a thread", variant: "primary", checks: "set_options", run: () => void run({ action: "set_options", options: { ...body.options, as_thread: true } }) },
            changeTime,
            ...declineAction,
          ];
        if (card.problem?.kind === "failed" || body.state === "failed") return [{ label: "Retry", variant: "primary", checks: "retry", run: () => void run({ action: "retry" }) }, changeTime, ...declineAction];
        if (!sameOptions(options, body.options))
          return [
            { label: "Save changes", variant: "primary", run: () => void run({ action: "set_options", options: savedOptions(body, options) }) },
            { label: "Undo changes", variant: "secondary", run: () => setOptions(body.options) },
          ];
        return [{ ...primary(), disabled: approveBlocked(body, options) ?? undefined }, changeTime, ...declineAction];
      }
      case "correction":
        return [primary(editing ? "Keep edited rule" : PRIMARY_ACTION.correction), editAction(), ...declineAction];
      case "plan": {
        const left = card.body.items.length - dropped.size;
        return [
          { ...primary(dropped.size ? `Approve ${left} of ${card.body.items.length}` : PRIMARY_ACTION.plan), disabled: left === 0 ? "Keep at least one item, or skip the card." : undefined },
          ...declineAction,
        ];
      }
    }
  })();

  // The price card shows its price large in the body; `meta` already names the account and time.
  const foot = [card.priceCredits !== null && card.kind !== "price" ? priceLabel(card.priceCredits) : null, card.meta || null].filter(Boolean).join(" · ");
  const decided = decidedNote(card);
  /** The time picker's zone: a schedule card's, or a post card's that carries its time. */
  const pickerZone = card.body.kind === "schedule" ? card.body.timezone : proposed?.timezone ?? null;

  const headRow = (
    <span className="flex justify-between gap-3 text-[11.5px] font-normal text-subtle">
      <span>
        {numeral ? <span className="text-[12.5px] font-normal text-subtle">{numeral} </span> : null}
        {head}
      </span>
      {note ? <span>{note}</span> : null}
    </span>
  );

  return (
    <article className={cn("flex min-w-0 flex-col", framed && "overflow-hidden rounded-xl border bg-card")} data-open={open || undefined} data-status={card.status} data-testid="approval-card" data-card-id={card.id} aria-label={`${head}: ${card.title}`}>
      {onToggle ? (
        <Heading className="m-0 [font:inherit]">
          <button type="button" className="flex min-h-[46px] w-full cursor-pointer flex-col items-stretch gap-0.5 border-0 bg-transparent px-4 py-2 text-left text-foreground [font:inherit] hover:bg-accent" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
            {headRow}
            <span className="text-[13.5px] font-medium">{card.title}</span>
          </button>
        </Heading>
      ) : (
        <Heading className="sr-only">
          {headRow}
          <span>{card.title}</span>
        </Heading>
      )}

      {open ? (
        <div id={bodyId} className={cn("flex flex-col gap-3", framed && (onToggle ? "px-4 pt-1 pb-4" : "p-4"))}>
          {proposed ? <PostWhen proposed={proposed} /> : null}
          {card.body.kind === "post" ? (
            <PostBody
              body={card.body}
              cardId={card.id}
              editing={postEditing}
              draft={draft}
              onDraft={setDraft}
              // The card shows one post, and that is the one it sends. Another first line replaces the first line only,
              // so what the founder already fixed below it stays.
              onPick={(text, from) => {
                setShown(text);
                setDraft((was) => swapFirstLine(was, from, text));
              }}
              onRewrite={canRewrite ? (platform) => void rewrite(platform) : undefined}
              rewriting={rewriting}
              photos={
                postItem && card.status === "waiting" && !card.body.platforms.some((p) => p.thread) ? (
                  <PostPhotos
                    itemId={postItem}
                    photos={card.body.photos ?? []}
                    sample={sample}
                    onError={toast}
                    onCard={(next) => {
                      if (next) setChanged({ from: given, card: next });
                      toast(next ? "Photos saved. Approve the post with them." : "Photos saved. Its schedule cards ask you again.");
                    }}
                  />
                ) : card.body.photos?.length ? (
                  <PhotoStrip photos={card.body.photos} label="Your photos, in posting order" />
                ) : null
              }
            />
          ) : card.body.kind === "reply" ? (
            <ReplyBody body={card.body} />
          ) : card.body.kind === "goal" ? (
            <GoalBody body={card.body} />
          ) : card.body.kind === "script" ? (
            <ScriptBody
              body={card.body}
              cardId={card.id}
              editing={editing}
              beat={beat}
              draft={draft}
              onDraft={setDraft}
              onBeat={(index) => {
                setBeat(index);
                setDraft(beats[index]?.words ?? "");
              }}
            />
          ) : card.body.kind === "price" ? (
            <PriceBody body={card.body} price={card.priceCredits} />
          ) : card.body.kind === "finished_video" ? (
            <FinishedVideoBody body={card.body} cardId={card.id} editable={captionsBlocked} onSaveCaption={saveCaption} />
          ) : card.body.kind === "shorts_batch" ? (
            <ShortsBody body={card.body} cardId={card.id} editable={captionsBlocked} onSaveCaption={saveCaption} />
          ) : card.body.kind === "schedule" ? (
            <ScheduleBody body={card.body} cardId={card.id} options={options} onOptions={setOptions} onCopyPart={(post, index) => void copyPart(post, index)} onSaveCaption={saveCaption} editable={blocked ?? (busy ? "Wait for the decision to finish." : card.body.state === "failed" || card.body.state === "no_account" || card.body.state === "unconfirmed" ? "It posts as you approved it; change the time to start again." : null)} />
          ) : card.body.kind === "plan" ? (
            <PlanBody
              body={card.body}
              cardId={card.id}
              dropped={dropped}
              editable={captionsBlocked}
              onToggle={(itemId) =>
                setDropped((was) => {
                  const next = new Set(was);
                  if (!next.delete(itemId)) next.add(itemId);
                  return next;
                })
              }
            />
          ) : (
            <CorrectionBody body={card.body} editing={editing} draft={draft} onDraft={setDraft} />
          )}

          {card.body.kind === "post" && postEditing && draft.trim() !== shown ? (
            <ReasonChips label="What did you fix? Optional. Ferreto learns from it." value={fixCode} onChange={setFixCode} only={FIX_REASONS} disabled={busy} />
          ) : null}
          {card.autoAt && card.status === "waiting" ? (
            <p className={cardState("decided_elsewhere")} data-testid="post-auto">
              <b>Autopilot</b>
              <span>{autoLabel(card.autoAt)}. Edit or skip it before then; Approve sends it to the schedule now.</span>
            </p>
          ) : null}
          {/* A post card's time line already names where and when; its "2 versions · X · goes out…" repeated it. */}
          {/* A time card's "Posts from @handle" repeats its Where box. */}
          {foot && !((proposed || card.kind === "schedule") && card.priceCredits === null) ? <div className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">{foot}</div> : null}

          {"lookNote" in card.body && card.body.lookNote ? (
            <p className={cardState("expired")} data-testid="look-note">
              <b>Look check</b>
              <span>{card.body.lookNote.replace(/^look check:\s*/i, "").replace(/^./, (c) => c.toUpperCase())}</span>
            </p>
          ) : null}

          {card.body.kind === "schedule" && card.body.lastError && !card.problem && card.status === "waiting" && card.body.state !== "waiting" ? (
            <p className={cardState(card.body.state === "failed" || card.body.state === "unconfirmed" ? "failed" : "expired")}>
              <b>{STATE_LABEL[card.body.state]}</b>
              <span>
                {card.body.lastError}
                {card.body.state === "missed" ? " This is a new time: approve it, change it or cancel." : ""}
              </span>
            </p>
          ) : null}
          {card.body.kind === "schedule" && card.body.publishedUrl ? (
            <p className={cardState("decided_elsewhere")}>
              <b>Published</b>
              <a href={card.body.publishedUrl} target="_blank" rel="noopener noreferrer">
                Open the post
              </a>
            </p>
          ) : null}

          {card.problem ? (
            <p className={cardState(card.problem.kind)}>
              <b>{PROBLEM_LABEL[card.problem.kind]}</b>
              <span>{card.problem.text}</span>
              {card.problem.kind === "needs_credits" ? <Link href="/app/billing">Top up</Link> : null}
            </p>
          ) : decided ? (
            <p className={cardState("decided_elsewhere")}>
              <b>Decided</b>
              <span>{decided}</span>
            </p>
          ) : null}

          {moving && pickerZone ? (
            <form
              className="flex flex-col gap-2 [&_fieldset]:m-0 [&_fieldset]:min-w-0 [&_fieldset]:border-0 [&_fieldset]:p-0 [&_legend]:mb-1.5 [&_legend]:p-0 [&_legend]:text-[13px]"
              onSubmit={(event) => {
                event.preventDefault();
                const at = fromLocalInput(newTime, pickerZone);
                if (at) void run({ action: "change_time", publishAt: at });
              }}
            >
              <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor={`${card.id}-time`}>
                <span>
                  {card.body.kind === "post"
                    ? `New time, your time (${pickerZone}). The card shows it before you approve.`
                    : `New time, your time (${pickerZone}). A new card asks you to approve it.`}
                </span>
                <input id={`${card.id}-time`} className={cn(inputClassName, "h-8")} type="datetime-local" required value={newTime} autoFocus onChange={(event) => setNewTime(event.target.value)} />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="submit" variant="primary" compact disabled={busy || !fromLocalInput(newTime, pickerZone)}>
                  Save new time
                </Button>
                <Button variant="quiet" compact onClick={() => setMoving(false)}>
                  Keep this time
                </Button>
              </div>
            </form>
          ) : declining && decline ? (
            <form
              className="flex flex-col gap-2 [&_fieldset]:m-0 [&_fieldset]:min-w-0 [&_fieldset]:border-0 [&_fieldset]:p-0 [&_legend]:mb-1.5 [&_legend]:p-0 [&_legend]:text-[13px]"
              onSubmit={(event) => {
                event.preventDefault();
                if (card.kind === "post") {
                  // Words of their own only with "Something else"; a chip alone says it.
                  const words = reasonCode === "OTHER" ? reason.trim() || undefined : undefined;
                  void run({ action: "skip", ...(reasonCode ? { reasonCode } : {}), ...(words ? { reason: words } : {}) });
                  return;
                }
                void run({ action: decline.action, reason: reason.trim() || undefined });
              }}
            >
              {card.kind === "post" ? (
                <ReasonChips label="Why skip it? Optional. Ferreto learns from it." value={reasonCode} onChange={setReasonCode} disabled={busy} />
              ) : null}
              {card.kind !== "post" || reasonCode === "OTHER" ? (
                <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground">
                  <span>{card.kind === "post" ? "What was wrong with it?" : "Why? Ferreto learns from it (optional)"}</span>
                  <input className={inputClassName} value={reason} maxLength={400} autoFocus onChange={(event) => setReason(event.target.value)} />
                </label>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="submit" variant="primary" compact disabled={busy}>
                  {decline.label}
                </Button>
                <Button variant="quiet" compact onClick={() => setDeclining(false)}>
                  Keep it
                </Button>
              </div>
            </form>
          ) : card.status !== "waiting" || card.problem?.kind === "decided_elsewhere" ? null : (
            <div className="flex flex-wrap justify-end gap-2">
              {actions.map((action) =>
                "href" in action ? (
                  <ButtonLink key={action.label} variant={action.variant} compact href={action.href}>
                    {action.label}
                  </ButtonLink>
                ) : (
                  <Button
                    key={action.label}
                    variant={action.variant}
                    compact
                    disabled={busy || !!action.disabled || (!!blockedFor(action) && action.label !== "Stop editing")}
                    title={action.disabled ?? blockedFor(action) ?? undefined}
                    onClick={action.run}
                  >
                    {action.label}
                  </Button>
                ),
              )}
            </div>
          )}
          {blocked && card.status === "waiting" && !card.problem ? <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-normal text-subtle [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-2">{blocked}</p> : null}
        </div>
      ) : null}
    </article>
  );
}
