"use client";

import Link from "next/link";

import { useShellState } from "@/components/shell-v2/ShellState";
import { buttonVariants } from "@/components/shadcn/button";
import { creditsText, daysText } from "@/lib/billing/credits";
import { cn } from "@/lib/utils";

/** Under this many days left, the chip turns amber: time to top up before anything stops. */
const LOW_DAYS = 3;

/**
 * "About 14 days left · 7.42" in the top bar, the way to Billing: days say what a number of credits does not
 * (owner, 2026-12-26). While nothing uses credits it is the number alone. Demo mode has its own bar, so nothing here.
 */
export function CreditsChip() {
  const { demo, wallet } = useShellState();
  if (demo) return null;
  const credits = creditsText(wallet.balance);
  const days = wallet.days ? daysText(wallet.days) : null;
  const low = wallet.out || (wallet.days != null && wallet.days <= LOW_DAYS);
  return (
    <Link
      href="/app/billing"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 gap-1.5 whitespace-nowrap no-underline tabular-nums", low && "border-warning text-warning")}
      aria-label={days ? `Credits for about ${days}: ${credits} left` : `${credits} credits left`}
      title={days ? `About ${days} at today's pace` : undefined}
      data-testid="credits-chip"
    >
      {days ? (
        <>
          <span className="font-semibold">
            <span className="max-sm:hidden">About </span>
            {days}
            <span className="max-sm:hidden"> left</span>
          </span>
          <span className="font-normal text-muted-foreground max-md:hidden">{credits} credits</span>
        </>
      ) : (
        <>
          <span className="font-semibold">{credits}</span>
          <span className="font-normal text-muted-foreground max-sm:sr-only">credits</span>
        </>
      )}
    </Link>
  );
}
