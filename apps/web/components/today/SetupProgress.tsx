"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { api } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { buttonVariants } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { useShellState } from "@/components/shell-v2/ShellState";
import { SETUP_MAX_MS, setupSteps, setupWorking, type OnboardingStatus, type SetupStep } from "@/lib/cmo/onboard-status";
import { cn } from "@/lib/utils";

import { useWorkspace } from "./workspace";

const POLL_MS = 2_500;

/**
 * At the top of the Feed while a new account is being set up (owner, 2026-12-22): each step as it ends, and the feed
 * under it reads again so its result is there at once. Gone when nothing it started is still running.
 */
export function SetupProgress() {
  const { workChanged } = useShellState();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const ended = useRef<string | null>(null);
  const { reload } = useWorkspace();
  const changed = useRef(() => {});
  changed.current = () => {
    workChanged();
    reload();
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let gone = false;
    const read = async () => {
      const next = await api<OnboardingStatus>("/cmo/onboarding").catch(() => null);
      if (gone) return;
      if (next) {
        setStatus(next);
        const over = setupSteps(next).filter((s) => s.state === "done" || s.state === "failed").map((s) => s.id).join();
        // The first read counts too: a step may have ended after the page read its data and before this.
        if (next.run && over !== ended.current && Date.now() - Date.parse(next.run.createdAt) < SETUP_MAX_MS) changed.current();
        ended.current = over;
      }
      if (!next || setupWorking(next, Date.now())) timer = setTimeout(() => void read(), POLL_MS);
    };
    void read();
    return () => {
      gone = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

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
  if (!setupWorking(status, Date.now())) return null;
  const steps = setupSteps(status);
  const over = steps.filter((s) => s.state === "done" || s.state === "failed").length;
  return (
    <Card className="mb-6 gap-4 p-5" data-testid="setup-progress">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-base font-semibold tracking-tight">Setting up your business…</h2>
        <span className="text-sm text-muted-foreground tabular-nums">
          {over} of {steps.length}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${Math.max(4, (over / steps.length) * 100)}%` }} />
      </div>
      <ul className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-2.5 p-0 text-sm max-sm:grid-cols-1" aria-live="polite">
        {steps.map((step) => (
          <li key={step.id} className="flex items-center gap-2.5" data-testid="setup-step" data-state={step.state}>
            <StepMark state={step.state} />
            <span className={cn(step.state === "waiting" && "text-muted-foreground")}>{step.label}</span>
            {step.state === "failed" ? <span className="text-muted-foreground">did not finish</span> : null}
          </li>
        ))}
      </ul>
      <p className="m-0 text-sm text-muted-foreground">Results show up below as they are ready. It takes a few minutes, and you can look around meanwhile.</p>
    </Card>
  );
}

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
