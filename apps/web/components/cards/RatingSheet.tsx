"use client";

/**
 * "Rate your first drafts" (cmo-review-3 2.2). The founder rates up to five versions of waiting posts (thumbs, a
 * reason on a thumbs down, a short note), the CMO turns the round into rules, and the sheet shows them ticked and
 * editable under "Ferreto learned:" with one button, "Use these rules". Rating is not deciding: the cards stay.
 *
 * Opened from Today's row (session B): `<RatingSheet open onClose={…} />`. Everything reads and writes through
 * `/api/v1/cmo/ratings` under the founder's session.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Button, ButtonLink } from "@/components/ui";
import type { RatingSheet as Sheet } from "@/lib/cmo/voice";

import type { DraftReason } from "./labels";
import { ReasonChips } from "./ReasonChips";

import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { cardState, reasonChip } from "./card-classes";

type Rating = { verdict: "up" | "down" | null; reasonCode: DraftReason | null; note: string };
type Edit = { on: boolean; text: string };

const POLL_MS = 2_000;
/** A round's job runs within a minute; after this the sheet says it is still learning and stops asking. */
const POLL_LIMIT = 45;

const key = (d: { itemId: string; version: number }) => `${d.itemId}:${d.version}`;

export function RatingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ratings, setRatings] = useState<Record<string, Rating>>({});
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const polls = useRef(0);

  const load = useCallback(async () => {
    try {
      const next = await api<Sheet>("/cmo/ratings");
      setSheet(next);
      setError(null);
      setEdits((was) => {
        const out = { ...was };
        for (const rule of next.latest?.rules ?? []) out[rule.id] ??= { on: true, text: rule.rule };
        return out;
      });
      return next;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The drafts could not be read. Try again.");
      return null;
    }
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setSaved(null);
      polls.current = 0;
      void load();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, load]);

  // While the round is being read, ask again every two seconds (a minute at most).
  useEffect(() => {
    if (!open || sheet?.latest?.state !== "learning" || polls.current >= POLL_LIMIT) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      void load();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [open, sheet, load]);

  const rated = Object.entries(ratings).filter(([, r]) => r.verdict);

  async function send() {
    if (!sheet || busy || !rated.length) return;
    setBusy(true);
    try {
      await api("/cmo/ratings", jsonBody({
        ratings: sheet.drafts.flatMap((d) => {
          const r = ratings[key(d)];
          if (!r?.verdict) return [];
          return [{
            itemId: d.itemId,
            version: d.version,
            verdict: r.verdict,
            ...(r.verdict === "down" && r.reasonCode ? { reasonCode: r.reasonCode } : {}),
            ...(r.note.trim() ? { note: r.note.trim() } : {}),
          }];
        }),
      }));
      polls.current = 0;
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Your ratings were not sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    const latest = sheet?.latest;
    if (!latest || busy) return;
    const ticked = latest.rules.filter((r) => edits[r.id]?.on).map((r) => ({ id: r.id, text: (edits[r.id]?.text ?? r.rule).trim() }));
    if (ticked.some((r) => r.text.length < 3 || r.text.length > 200)) return setError("Write each rule in 3 to 200 characters.");
    setBusy(true);
    try {
      const out = await api<{ accepted: number }>("/cmo/ratings/accept", jsonBody({ round: latest.round, rules: ticked }));
      setSaved(out.accepted);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The rules were not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const set = (k: string, change: Partial<Rating>) =>
    setRatings((was) => ({ ...was, [k]: { ...(was[k] ?? { verdict: null, reasonCode: null, note: "" }), ...change } }));

  const latest = sheet?.latest ?? null;
  const ready = latest?.state === "ready" && latest.rules.length > 0;

  return (
    <dialog ref={ref} className="m-auto max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] overflow-y-auto rounded-xl border bg-card p-6 text-foreground shadow-lg backdrop:bg-black/30" aria-labelledby="rating-sheet-title" data-testid="rating-sheet" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <h2 id="rating-sheet-title" className="m-0 text-[17px] font-semibold">
          {ready ? "What Ferreto learned" : "Rate your first drafts"}
        </h2>
        {error ? (
          <p className={cardState("failed")} role="alert">
            <b>Not saved</b>
            <span>{error}</span>
          </p>
        ) : null}

        {saved !== null ? (
          <>
            <p>{saved === 0 ? "No rules kept. Your drafts stay as they are." : `${saved} ${saved === 1 ? "rule" : "rules"} saved. Every draft from now on follows ${saved === 1 ? "it" : "them"}.`}</p>
            <div className="flex flex-wrap gap-1.5">
              <ButtonLink variant="secondary" compact href="/app?doc=voice">
                See your voice
              </ButtonLink>
              <Button variant="primary" compact onClick={() => ref.current?.close()}>
                Done
              </Button>
            </div>
          </>
        ) : ready ? (
          <>
            <p className="text-muted-foreground">From your ratings. Untick a rule you do not want, or change its words.</p>
            <ul className="m-0 flex list-none flex-col gap-3 p-0 [&_li]:flex [&_li]:items-center [&_li]:gap-2 [&_input[type=checkbox]]:size-[18px] [&_input[type=checkbox]]:flex-none">
              {latest.rules.map((rule) => {
                const edit = edits[rule.id] ?? { on: true, text: rule.rule };
                return (
                  <li key={rule.id} data-testid="rating-rule">
                    <input
                      type="checkbox"
                      aria-label={`Use the rule: ${edit.text}`}
                      checked={edit.on}
                      disabled={busy}
                      onChange={(event) => setEdits((was) => ({ ...was, [rule.id]: { ...edit, on: event.target.checked } }))}
                    />
                    <input
                      className={cn(inputClassName, "h-8")}
                      aria-label="The rule's words"
                      value={edit.text}
                      maxLength={200}
                      disabled={busy || !edit.on}
                      onChange={(event) => setEdits((was) => ({ ...was, [rule.id]: { ...edit, text: event.target.value } }))}
                    />
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="primary" compact disabled={busy} onClick={() => void accept()}>
                Use these rules
              </Button>
              <Button variant="quiet" compact onClick={() => ref.current?.close()}>
                Later
              </Button>
            </div>
          </>
        ) : latest?.state === "learning" ? (
          <p aria-live="polite">{polls.current >= POLL_LIMIT ? "Still reading your ratings. Come back in a minute." : "Ferreto is reading your ratings…"}</p>
        ) : !sheet ? (
          <p className="text-muted-foreground" aria-busy="true">
            Loading your drafts…
          </p>
        ) : sheet.drafts.length === 0 ? (
          <>
            <p>
              {latest?.state === "failed"
                ? "Ferreto could not read your last ratings. You can rate again tomorrow."
                : latest?.state === "done" && latest.rules.length === 0 && sheet.ratedToday
                  ? "Nothing to change. Ferreto keeps writing the way you liked."
                  : sheet.ratedToday
                    ? "You rated drafts today. Rate again tomorrow."
                    : "No drafts wait for you right now. They come with your next plan."}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="primary" compact onClick={() => ref.current?.close()}>
                Close
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">Rating does not approve anything, and the drafts stay in your queue. Ferreto turns your ratings into a few rules for you to check.</p>
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {sheet.drafts.map((draft) => {
                const k = key(draft);
                const r = ratings[k] ?? { verdict: null, reasonCode: null, note: "" };
                return (
                  <li key={k} className="flex flex-col gap-2 rounded-xl border bg-background p-3" data-testid="rating-draft">
                    <p className="m-0 text-sm leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.words}</p>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Your rating">
                      <button type="button" className={reasonChip} aria-pressed={r.verdict === "up"} disabled={busy} onClick={() => set(k, { verdict: r.verdict === "up" ? null : "up", reasonCode: null })}>
                        👍 <span className="sr-only">Good</span>
                      </button>
                      <button type="button" className={reasonChip} aria-pressed={r.verdict === "down"} disabled={busy} onClick={() => set(k, { verdict: r.verdict === "down" ? null : "down" })}>
                        👎 <span className="sr-only">Not good</span>
                      </button>
                    </div>
                    {r.verdict === "down" ? <ReasonChips label="What is wrong with it? (optional)" value={r.reasonCode} onChange={(code) => set(k, { reasonCode: code })} disabled={busy} /> : null}
                    {r.verdict ? (
                      <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground">
                        <span>A note for Ferreto (optional)</span>
                        <input className={cn(inputClassName, "h-8")} value={r.note} maxLength={200} disabled={busy} onChange={(event) => set(k, { note: event.target.value })} />
                      </label>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="primary" compact disabled={busy || rated.length === 0} onClick={() => void send()}>
                {rated.length ? `Send ${rated.length} ${rated.length === 1 ? "rating" : "ratings"}` : "Rate a draft first"}
              </Button>
              <Button variant="quiet" compact onClick={() => ref.current?.close()}>
                Later
              </Button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
