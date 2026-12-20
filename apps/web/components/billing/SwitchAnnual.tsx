"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { billedLine, termName, type PrepaidTerm } from "@/components/landing/data";

/**
 * Monthly → the prepaid plan on sale (`POST /api/v1/billing/switch`, A7): 3 months from 2026-12-01, a year before.
 * Creem charges the prorated difference at once and the webhook moves the plan a few seconds later, so the button asks
 * once, says "Switching…", then reloads the page's numbers.
 */
export function SwitchAnnual({ slug, billed, term }: { slug: string; billed: number; term: PrepaidTerm }) {
  const router = useRouter();
  const [step, setStep] = useState<"idle" | "confirm" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const name = termName(term).toLowerCase();

  async function go() {
    setStep("busy");
    setError(null);
    const response = await fetch("/api/v1/billing/switch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product: slug }),
    }).catch(() => null);
    if (response?.ok) {
      setStep("done");
      // The plan changes when Creem's webhook lands: read the page again a little later.
      window.setTimeout(() => router.refresh(), 4000);
      return;
    }
    const data = (await response?.json().catch(() => null)) as { detail?: string } | null;
    setError(data?.detail ?? "Could not switch your plan. Please try again.");
    setStep("confirm");
  }

  if (step === "done") {
    return (
      <span className="text-[12.5px] text-subtle" role="status">
        Switching to {name}. Your plan updates in a few seconds.
      </span>
    );
  }
  if (step === "idle") {
    return (
      <button type="button" className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-input bg-transparent px-3 text-sm text-foreground no-underline hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50" onClick={() => setStep("confirm")}>
        Switch to {name}
      </button>
    );
  }
  return (
    <div role="group" aria-label={`Switch to ${name}`} style={{ display: "flex", flexDirection: "column", gap: "6px", flexBasis: "100%" }}>
      <span className="text-[12.5px] text-subtle">
        {billedLine(term, billed)}. Creem charges the prorated difference now, and your allowance stays monthly.
      </span>
      {error ? (
        <span className="text-[12.5px] text-subtle" role="alert" style={{ color: "var(--warn)" }}>
          {error}
        </span>
      ) : null}
      <span style={{ display: "flex", gap: "8px" }}>
        <button type="button" className="h-7 cursor-pointer rounded-sm border-0 bg-transparent px-2.5 text-[13.5px] text-muted-foreground hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50" disabled={step === "busy"} onClick={() => setStep("idle")}>
          Cancel
        </button>
        <button type="button" className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border-0 bg-primary px-3.5 text-sm font-semibold text-primary-foreground no-underline hover:bg-[var(--accent-hover)] hover:text-primary-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-primary" disabled={step === "busy"} onClick={() => void go()}>
          {step === "busy" ? "Switching…" : "Switch and pay the difference"}
        </button>
      </span>
    </div>
  );
}
