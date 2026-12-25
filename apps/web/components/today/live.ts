"use client";

import { useId, useRef } from "react";

import { useLive } from "@/components/clipping/useLive";
import { useShellAccount } from "@/components/clipping/web/WebShell";

/**
 * Reads a screen again the moment its work changes: a draft lands (its card), a decision made on another device, a post
 * that went out or moved (its slot), a line in the log. Until 2026-12-24 the agent's Drafts and Calendar waited for a
 * page load. One channel per caller, because Supabase hands a same-named channel back already subscribed.
 */
export function useLiveWork(reload: () => void, enabled: boolean): void {
  const { userId } = useShellAccount();
  const filter = userId ? `user_id=eq.${userId}` : null;
  const scope = `work-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  // An approval writes a card, a slot and a log line at once: one read answers the three.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soon = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(reload, 150);
  };
  useLive("approvals", filter, soon, enabled, false, scope);
  useLive("schedule_slots", filter, soon, enabled, false, scope);
  useLive("work_order_events", filter, soon, enabled, false, scope);
}

/**
 * The first of `ids`, and the same one for as long as it is listed. A card open on the screen must not close because a
 * newer one arrived above it while the founder was editing its words.
 */
export function useHeldFirst(ids: readonly string[]): string | null {
  const held = useRef<string | null>(null);
  if (held.current === null || !ids.includes(held.current)) held.current = ids[0] ?? null;
  return held.current;
}
