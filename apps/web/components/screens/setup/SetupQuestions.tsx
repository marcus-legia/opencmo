"use client";

import { useEffect, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/ui";
import { HEARD_FROM, POST_PLATFORMS, type OnboardingStatus } from "@/lib/cmo/onboard-status";

import { ErrorNote } from "../parts";

import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";

/**
 * Optional questions while onboarding runs (CMO review 3, 3.2): who the founder sells to (wave 3, the fit test: it
 * becomes the Strategy's ideal customer and steers the first scan), the X handle, the platforms the founder posts
 * on, how they heard of Ferreto. Skip hides them; nothing waits on them. Saved through `cmo_onboarding_answers`, which
 * puts the handle and the platforms into the documents the CMO reads (the plan reads them if it has not started yet,
 * the next one otherwise).
 */
export function SetupQuestions({ status }: { status: OnboardingStatus }) {
  const [handle, setHandle] = useState(status.answers.xHandle ?? "");
  const [handleTouched, setHandleTouched] = useState(Boolean(status.answers.xHandle));
  const [platforms, setPlatforms] = useState<string[]>(status.answers.platforms ?? []);
  const [heard, setHeard] = useState(status.answers.heardFrom ?? "");
  const [note, setNote] = useState("");
  // Who they sell to: chips cut from the website's audience, plus anything the founder types. Joined into one line.
  const [buyers, setBuyers] = useState<string[]>(status.answers.sellsTo ? [status.answers.sellsTo] : []);
  const [buyerText, setBuyerText] = useState("");
  const chips = [...new Set([...(status.suggestedBuyers ?? []), ...buyers])].slice(0, 8);
  const [state, setState] = useState<"open" | "saving" | "saved" | "skipped">("open");
  const [error, setError] = useState<string | null>(null);

  // The CMO may find the handle on the website while the founder is still here: prefill it, unless they typed one.
  useEffect(() => {
    if (!handleTouched && status.suggestedHandle) setHandle(status.suggestedHandle);
  }, [status.suggestedHandle, handleTouched]);

  if (state === "skipped") return null;
  if (state === "saved") {
    return (
      <aside className="flex min-w-0 flex-col rounded-xl border bg-card text-card-foreground shadow-sm max-w-[400px] flex-[1_1_300px]" data-testid="setup-questions-saved">
        <div className="px-[18px] py-4">
          <p role="status">Saved. Ferreto plans with these answers.</p>
        </div>
      </aside>
    );
  }

  async function save() {
    const answers: Record<string, unknown> = {};
    const sellsTo = [...buyers, buyerText.trim()].filter(Boolean).join(", ").slice(0, 160);
    if (sellsTo) answers.sells_to = sellsTo;
    if (handle.trim()) answers.x_handle = handle.trim();
    if (platforms.length) answers.platforms = platforms;
    if (heard) {
      answers.heard_from = heard;
      if (heard === "other" && note.trim()) answers.heard_from_note = note.trim();
    }
    if (!Object.keys(answers).length) {
      setState("skipped");
      return;
    }
    setState("saving");
    setError(null);
    try {
      await api("/cmo/onboarding/answers", jsonBody(answers));
      setState("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your answers.");
      setState("open");
    }
  }

  return (
    <aside className="flex min-w-0 flex-col rounded-xl border bg-card text-card-foreground shadow-sm max-w-[400px] flex-[1_1_300px]" aria-labelledby="setup-questions-title" data-testid="setup-questions">
      <form
        className="px-[18px] py-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 id="setup-questions-title" className="m-0 flex flex-wrap items-center gap-2.5 text-[15px] leading-normal font-semibold text-foreground">
          While you wait (optional)
        </h2>
        <fieldset className="m-0 flex flex-wrap gap-x-3.5 gap-y-1.5 border-0 p-0 [&_legend]:pb-1.5 [&_legend]:text-[13px]" data-testid="setup-buyers">
          <legend>Who do you sell to?</legend>
          {chips.map((chip) => {
            const on = buyers.includes(chip);
            return (
              <button
                key={chip}
                type="button"
                className="h-7 cursor-pointer rounded-full border bg-transparent px-3 text-[13px] text-inherit [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
                aria-pressed={on}
                onClick={() => setBuyers((list) => (on ? list.filter((b) => b !== chip) : [...list, chip]))}
              >
                {chip}
              </button>
            );
          })}
          <input
            className={cn(inputClassName, "min-w-0 flex-[1_1_220px]")}
            type="text"
            aria-label="Who you sell to, in your words"
            placeholder={chips.length ? "Or say it in your words" : "Freelance designers, small agencies…"}
            maxLength={160}
            value={buyerText}
            onChange={(event) => setBuyerText(event.target.value)}
          />
        </fieldset>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="setup-handle">
          Your X handle
          <input
            id="setup-handle"
            className={inputClassName}
            type="text"
            placeholder="@yourhandle"
            autoComplete="off"
            value={handle}
            onChange={(event) => {
              setHandleTouched(true);
              setHandle(event.target.value);
            }}
          />
        </label>
        <fieldset className="m-0 flex flex-wrap gap-x-3.5 gap-y-1.5 border-0 p-0 [&_legend]:pb-1.5 [&_legend]:text-[13px]">
          <legend>Where do you post?</legend>
          {POST_PLATFORMS.map((platform) => (
            <label key={platform.id} className="inline-flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={platforms.includes(platform.id)}
                onChange={(event) =>
                  setPlatforms((list) => (event.target.checked ? [...list, platform.id] : list.filter((id) => id !== platform.id)))
                }
              />
              {platform.label}
            </label>
          ))}
        </fieldset>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="setup-heard">
          How did you hear about Ferreto?
          <select id="setup-heard" className={inputClassName} value={heard} onChange={(event) => setHeard(event.target.value)}>
            <option value="">Pick one</option>
            {HEARD_FROM.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {heard === "other" ? (
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="setup-heard-note">
            Where?
            <input id="setup-heard-note" className={inputClassName} type="text" maxLength={100} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        ) : null}
        {error && <ErrorNote>{error}</ErrorNote>}
        <span className="flex flex-wrap justify-end gap-2">
          <Button type="submit" variant="primary" disabled={state === "saving"}>
            {state === "saving" ? "Saving…" : "Save"}
          </Button>
          <Button type="button" variant="secondary" disabled={state === "saving"} onClick={() => setState("skipped")}>
            Skip
          </Button>
        </span>
      </form>
    </aside>
  );
}
