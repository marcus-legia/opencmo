"use client";

import { useEffect, useState } from "react";

import { api } from "@/components/clipping/api";

const DAY = 86_400_000;
/** The notice starts this many days before an account that never paid is deleted. The privacy policy says the same. */
const NOTICE_DAYS = 30;

/**
 * The day an account that never paid is deleted, 12 months after sign-up (`purge_unpaid_accounts`), once it is near.
 * Null before that, for an account that paid, and while `on` is false.
 */
export function useDeletionDate(on = true): { date: string; days: number } | null {
  const [due, setDue] = useState<Date | null>(null);
  useEffect(() => {
    if (!on) return setDue(null);
    void api<{ paid: boolean; delete_after: string | null }>("/account/retention")
      .then((body) => setDue(body.paid || !body.delete_after ? null : new Date(body.delete_after)))
      .catch(() => setDue(null));
  }, [on]);

  if (!due) return null;
  const days = Math.max(0, Math.ceil((due.getTime() - Date.now()) / DAY));
  if (days > NOTICE_DAYS) return null;
  return { date: due.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }), days };
}
