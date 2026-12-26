"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { api } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { WorkScene, type Board } from "@/components/outreach/WorkScene";
import { buttonVariants } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { useShellState } from "@/components/shell-v2/ShellState";
import { HAND_OVER_MS, SETUP_MAX_MS, handingOver, setupSteps, setupWorking, type OnboardingStatus, type SetupStep } from "@/lib/cmo/onboard-status";
import type { RadarView } from "@/lib/outreach/view";
import { emailSteps, firstEmail, type RadarWork } from "@/lib/outreach/work";
import { cn } from "@/lib/utils";

import { siteLabel, useWorkspace } from "./workspace";

const POLL_MS = 2_500;

/**
 * At the top of the Feed while a new account is being set up (owner, 2026-12-22): each step as it ends, and the feed
 * under it reads again so its result is there at once. Beside the steps, the same work seen (owner, 2026-12-26). It
 * stays through the first search and the first email, then until the founder leaves the page; an account whose search
 * brought nothing sees it go when nothing is running.
 */
export function SetupProgress({ view, work, onShown }: { view: RadarView | null; work: RadarWork | null; onShown: (shown: boolean) => void }) {
  const { workChanged } = useShellState();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const ended = useRef<string | null>(null);
  const { reload, name, category, site, summary } = useWorkspace();
  /** This page showed the wait for the first email, so it also shows its arrival. */
  const waited = useRef(false);
  /** The first email it showed stays the one it shows, however many follow. */
  const shownEmail = useRef<string | null>(null);
  const known = useRef(false);
  const reloadBusiness = useRef(reload);
  reloadBusiness.current = reload;
  const changed = useRef(() => {});
  changed.current = () => {
    workChanged();
    reload();
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let gone = false;
    // Asked a little longer than it works: the next job may start after this one was seen to end.
    let until = Date.now() + HAND_OVER_MS;
    const read = async () => {
      const next = await api<OnboardingStatus>("/cmo/onboarding").catch(() => null);
      if (gone) return;
      if (next) {
        setStatus(next);
        const over = setupSteps(next).filter((s) => s.state === "done" || s.state === "failed").map((s) => s.id).join();
        // The first read counts too: a step may have ended after the page read its data and before this.
        if (next.run && over !== ended.current && Date.now() - Date.parse(next.run.createdAt) < SETUP_MAX_MS) changed.current();
        ended.current = over;
        // The business is known long before its line ends (five documents are one line): the picture shows it then.
        const product = next.run?.steps.some((s) => s.id === "product" && s.status === "done") ?? false;
        if (product && !known.current) reloadBusiness.current();
        known.current = product;
      }
      if (next && setupWorking(next, Date.now())) until = Date.now() + HAND_OVER_MS;
      if (!next || Date.now() < until) timer = setTimeout(() => void read(), POLL_MS);
    };
    void read();
    return () => {
      gone = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  /** When work was last seen; `quiet` draws the card once more when a hand-over turns out to be the end. */
  const busyAt = useRef<number | null>(null);
  const [, quiet] = useState(0);
  const paused = useRef(false);
  useEffect(() => {
    if (!paused.current) return;
    const timer = setTimeout(() => quiet((n) => n + 1), Math.max(0, (busyAt.current ?? 0) + HAND_OVER_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  });

  const shown = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  // After every draw: the Email card below words itself by whether this one is up.
  useEffect(() => {
    const now = card.current !== null;
    if (now !== shown.current) onShown(now);
    shown.current = now;
  });

  paused.current = false;
  if (!status?.run) return null;
  // A failure with documents in place is a rescan's, and Business said so where it was asked for.
  if (status.run.status === "failed" && !status.run.steps.some((s) => s.id === "product" && s.status === "done")) {
    return (
      <Card className="mb-6 flex-row flex-wrap items-center justify-between gap-3 p-4" role="alert" data-testid="setup-failed">
        <span className="text-sm">{status.run.error ?? "We could not finish setting up your business."}</span>
        <Link href="/app/setup" className={buttonVariants({ size: "sm" })}>
          Try again
        </Link>
      </Card>
    );
  }
  const setup = setupSteps(status);
  const zoned = setup.some((s) => s.id === "email" && s.state === "done");
  const email = view ? (view.people.find((p) => p.id === shownEmail.current && p.draft) ?? firstEmail(view)) : null;
  shownEmail.current = email?.id ?? null;
  const fresh = Date.now() - Date.parse(status.run.createdAt) < SETUP_MAX_MS;
  const steps: Step[] = [...setup];
  // The Email agent's own lines follow the step that tells it who to look for.
  steps.splice(setup.findIndex((s) => s.id === "email") + 1, 0, ...emailSteps(view, work, zoned));
  const now = Date.now();
  const busy = setupWorking(status, now) || (fresh && steps.some((s) => s.state === "running"));
  if (busy) busyAt.current = now;
  // The first email ends the wait at once; without it, a pause between two jobs keeps the card where it is.
  paused.current = !busy && email === null && handingOver(steps, busyAt.current, now);
  const working = busy || paused.current;
  if (working && !email) waited.current = true;
  const arrived = !working && email !== null && waited.current;
  if (!working && !arrived) return null;
  // Once it is over, a line that never started is not a promise.
  const lines = arrived ? steps.filter((s) => s.state !== "waiting") : steps;
  const running = (...ids: string[]) => steps.some((s) => ids.includes(s.id) && s.state === "running");
  const front: Board = running("site")
    ? "site"
    : running("documents")
      ? "business"
      : running("email", "find")
        ? "customers"
        : running("write") || email
          ? "email"
          : zoned || view?.zones.length
            ? "customers"
            : "business";
  const over = steps.filter((s) => s.state === "done" || s.state === "failed").length;
  return (
    <Card className="mb-6 gap-5 p-5 max-sm:p-4" ref={card} data-testid="setup-progress">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-base font-semibold tracking-tight">{arrived ? "Your first email is ready" : "Setting up your business…"}</h2>
        {arrived ? null : (
          <span className="text-sm text-muted-foreground tabular-nums">
            {over} of {steps.length}
          </span>
        )}
      </div>
      {arrived ? null : (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${Math.max(4, (over / steps.length) * 100)}%` }} />
        </div>
      )}
      <WorkScene
        front={front}
        busy={running("site", "documents", "email", "find", "write")}
        host={siteLabel(site) ?? "your website"}
        business={{ name, category, summary }}
        zones={(view?.zones ?? []).filter((z) => z.enabled)}
        work={work}
        email={email}
      />
      <ul className="m-0 grid list-none grid-flow-col grid-rows-[repeat(var(--rows),auto)] gap-x-6 gap-y-2.5 p-0 text-sm max-sm:grid-flow-row max-sm:grid-rows-none" style={{ "--rows": Math.ceil(lines.length / 2) } as CSSProperties} aria-live="polite">
        {lines.map((step) => (
          <li key={step.id} className="flex items-center gap-2.5" data-testid="setup-step" data-state={step.state}>
            <StepMark state={step.state} />
            <span className={cn(step.state === "waiting" && "text-muted-foreground")}>{step.label}</span>
            {step.state === "failed" ? <span className="text-muted-foreground">{step.note ?? "did not finish"}</span> : null}
          </li>
        ))}
      </ul>
      {arrived ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`/app/agents/email?person=${encodeURIComponent(email.id)}`} className={cn(buttonVariants({ variant: "brand" }), "max-sm:h-11 max-sm:w-full")} data-testid="setup-first-email">
            Read it
          </Link>
          <span className="text-sm text-muted-foreground">Nothing goes out until you send it.</span>
        </div>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">Results show up below as they are ready. It takes a few minutes, and you can look around meanwhile.</p>
      )}
    </Card>
  );
}

type Step = { id: string; label: string; state: SetupStep["state"]; note?: string };

function StepMark({ state }: { state: SetupStep["state"] }) {
  const base = "inline-flex size-5 shrink-0 items-center justify-center rounded-full";
  if (state === "done") {
    return (
      <span className={cn(base, "bg-success-wash text-success")}>
        <Icon name="check" size={12} />
      </span>
    );
  }
  if (state === "running") return <span className={cn(base, "animate-spin border-2 border-muted border-t-primary motion-reduce:animate-none")} />;
  return <span className={cn(base, "bg-muted text-xs text-muted-foreground")}>{state === "failed" ? "!" : null}</span>;
}
