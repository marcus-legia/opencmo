"use client";

import { useEffect, useState } from "react";
import type { ReactNode, SyntheticEvent } from "react";

import { useDeletionDate } from "@/components/billing/useDeletionDate";
import { Button } from "@/components/shadcn/button";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { useShellState } from "@/components/shell-v2/ShellState";

const POLL_MS = 3_000;

/**
 * What a founder in demo mode may press (owner, 2026-12-22): anything that only shows. Links, tabs, folding, closing.
 * Everything else is work, so it is locked by default and a new button cannot slip through; one that only shows
 * something carries `data-demo="ok"`, on itself or around it. The server refuses the same writes (`withApi`).
 */
export function demoAllows(target: Element): boolean {
  const control = target.closest("button, a, input, select, textarea, summary, label, [role=button], [role=switch], [role=combobox], [role=radio], [role=checkbox], [contenteditable=true]");
  if (!control) return true;
  if (control.closest('[data-demo="ok"]')) return true;
  if (control.closest('[data-demo="locked"]')) return false;
  if (control instanceof HTMLAnchorElement) return control.hasAttribute("href") && !/^(mailto|tel):/i.test(control.getAttribute("href") ?? "") && !control.hasAttribute("download");
  if (control.tagName === "SUMMARY" || control.getAttribute("role") === "tab" || control.hasAttribute("aria-expanded")) return true;
  return /^(close|fold|back|previous|next)\b/i.test(control.getAttribute("aria-label") ?? "");
}

/**
 * Around the whole frame: in demo mode the bar under the top bar, and every other press opens Add credits instead of
 * doing its work. A top-up unlocks it in place: the frame reads the account again and nothing moves.
 */
export function DemoGate({ className, children, ...data }: { className?: string; children: ReactNode; [key: `data-${string}`]: string | undefined }) {
  const { demo, addCredits } = useShellState();
  const stop = (event: SyntheticEvent) => {
    if (!demo || !(event.target instanceof Element) || demoAllows(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "click" || event.type === "submit" || event.type === "keydown") addCredits();
  };
  // Typing is a change too. `beforeinput` covers keys, paste and drops; React has no capture for the native event.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!root || !demo) return;
    const onInput = (event: Event) => {
      if (!(event.target instanceof Element) || demoAllows(event.target)) return;
      event.preventDefault();
      addCredits();
    };
    root.addEventListener("beforeinput", onInput, true);
    return () => root.removeEventListener("beforeinput", onInput, true);
  }, [root, demo, addCredits]);
  return (
    <div
      ref={setRoot}
      className={className}
      {...data}
      onClickCapture={stop}
      onSubmitCapture={stop}
      onDragStartCapture={stop}
      // A select, a switch and Radix's triggers act before the click.
      onPointerDownCapture={(event) => {
        if (demo && event.target instanceof Element && event.target.closest("select, [role=combobox], [aria-haspopup=menu]")) stop(event);
      }}
      onKeyDownCapture={(event) => {
        if (demo && [" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key) && event.target instanceof Element && event.target.closest("select, [role=combobox], [role=switch], [role=checkbox], [role=radio]")) stop(event);
      }}
    >
      {children}
    </div>
  );
}

/** Demo mode's one line, on every page; and, out of credits, the line that says the work is safe. */
export function CreditsBar() {
  const { demo, wallet, addCredits } = useShellState();
  const { refreshAccount } = useShellAccount();
  const deletion = useDeletionDate(demo);
  // Read after mount: the server render cannot see the query, and a different first render would not hydrate.
  const [paid, setPaid] = useState(false);
  useEffect(() => {
    setPaid(new URLSearchParams(window.location.search).get("paid") === "1");
  }, []);
  // Back from checkout: the credits land with Creem's webhook, usually within a minute.
  const waiting = demo && paid;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(refreshAccount, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, refreshAccount]);

  if (!demo && !wallet.out) return null;
  return (
    <div
      className="sticky top-12 z-20 flex min-h-11 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-b bg-primary-wash px-4 py-1.5 text-center text-sm max-sm:static max-sm:justify-between max-sm:text-left"
      role="status"
      data-demo="ok"
      data-testid={demo ? "demo-bar" : "credits-out"}
    >
      {waiting ? (
        <span>Payment received. Your credits arrive within a minute.</span>
      ) : demo ? (
        <>
          <span className="min-w-0 flex-[0_1_auto]">
            {deletion ? (
              <span data-testid="deletion-notice">
                <b className="font-semibold">This account is deleted on {deletion.date}.</b> Add credits to keep it.
              </span>
            ) : (
              <>
                <b className="font-semibold">Demo mode.</b> This is your real data. <span className="max-sm:hidden">Add credits to use it.</span>
              </>
            )}
          </span>
          <Button size="sm" onClick={() => addCredits()}>
            Add credits
          </Button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-[0_1_auto]">
            <b className="font-semibold">You&apos;re out of credits.</b> Your work is safe.
          </span>
          <Button size="sm" onClick={() => addCredits()}>
            Add credits
          </Button>
        </>
      )}
    </div>
  );
}
