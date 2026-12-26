"use client";

/**
 * The classic shell's notice before an account that never paid is deleted (12 months after sign-up; owner, 2026-12-26).
 * No email goes out, so this line and the demo bar's (`components/billing/DemoGate`) are the only notice.
 */

import Link from "next/link";

import { useDeletionDate } from "@/components/billing/useDeletionDate";

export function RetentionBanner({ billingHref }: { billingHref: string }) {
  const due = useDeletionDate();
  if (!due) return null;
  return (
    <div className={`retention-banner${due.days <= 7 ? " is-urgent" : ""}`} role="status" data-testid="retention-banner">
      <span>
        Accounts that never add credits are deleted 12 months after sign-up. Yours and all its projects will be deleted on <strong>{due.date}</strong>
        {` (${due.days === 0 ? "today" : `${due.days} day${due.days === 1 ? "" : "s"} left`})`} unless you add credits.
      </span>
      <Link href={billingHref}>Add credits</Link>
    </div>
  );
}
