"use client";

import Link from "next/link";

import { useShellState } from "@/components/shell-v2/ShellState";
import { buttonVariants } from "@/components/shadcn/button";
import { creditsText } from "@/lib/billing/credits";
import { cn } from "@/lib/utils";

/** "7.42 credits" in the top bar, the way to Billing. Demo mode has its own bar, so nothing here. */
export function CreditsChip() {
  const { demo, wallet } = useShellState();
  if (demo) return null;
  const text = creditsText(wallet.balance);
  return (
    <Link
      href="/app/billing"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 gap-1 whitespace-nowrap no-underline tabular-nums", wallet.out && "border-warning text-warning")}
      aria-label={`${text} credits left`}
      data-testid="credits-chip"
    >
      <span className="font-semibold">{text}</span>
      <span className="font-normal text-muted-foreground max-sm:sr-only">credits</span>
    </Link>
  );
}
