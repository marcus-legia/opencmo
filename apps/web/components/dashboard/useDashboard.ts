"use client";

import { useCallback, useEffect, useRef, useState, useId } from "react";

import { ApiError, api } from "@/components/clipping/api";
import { useLive } from "@/components/clipping/useLive";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { isPlanRequired } from "@/lib/plan-required";
import { decide, decidedMessage, type Decision } from "@/components/cards/decide";
import { approvedLine } from "@/components/cards/labels";
import { useShellState } from "@/components/shell-v2/ShellState";
import type { DepartmentName } from "@/components/shell-v2/nav";
import type { ApprovalCard } from "@/lib/screens/approval-card";
import type { Department } from "@/lib/screens/common";
import type { ScreenResponse } from "@/lib/screens/registry";
import { cardSubject } from "@/lib/screens/card-subject";

type Response = ScreenResponse<"dashboard">;

export type DashboardState = { status: "loading" } | { status: "error"; message: string } | ({ status: "ready" } & Response);

/** `?sample=1` on the page asks the route for the pure fixture (look checks; refused in production). */
function screenPath(): string {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("sample") === "1" ? "/screens/dashboard?sample=1" : "/screens/dashboard";
}

/**
 * The feed as it was last shown in this tab (decisions included), by path: coming back to the feed shows it at once and
 * reads again behind it, as `useScreen`'s cache does for the other screens. Memory only; a sign-out reloads the page.
 */
const shown = new Map<string, Extract<DashboardState, { status: "ready" }>>();

/**
 * The Dashboard's data (`GET /api/v1/screens/dashboard`, `DashboardScreen`) and its one write: deciding a card.
 * Shared by `/app` and `/app/inbox`, so both show the same queue. New cards and log lines arrive through
 * Realtime on `approvals` and `work_order_events`, which trigger a re-read under RLS.
 */
export function useDashboard() {
  const { reportQueue, toast } = useShellState();
  const { userId } = useShellAccount();
  const [state, setState] = useState<DashboardState>(() => (typeof window === "undefined" ? undefined : shown.get(screenPath())) ?? { status: "loading" });
  useEffect(() => {
    if (state.status === "ready") shown.set(screenPath(), state);
  }, [state]);
  // Approving or posting without a plan (cmo-review-3 A3): the card goes back and the plan sheet answers instead of a toast.
  const [planSheet, setPlanSheet] = useState(false);
  // Bumped by every decision: a read that started before it carries the old queue and must not overwrite it.
  const epoch = useRef(0);

  const load = useCallback(async () => {
    const started = epoch.current;
    try {
      const response = await api<Response>(screenPath());
      if (epoch.current === started) setState({ status: "ready", ...response });
    } catch (error) {
      if (epoch.current !== started) return;
      setState((current) =>
        // A failed refresh keeps what is on screen; only the first read shows the error.
        current.status === "ready" ? current : { status: "error", message: error instanceof ApiError ? error.message : "The Dashboard could not be read." },
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const realtime = state.status === "ready" && state.live.queue;
  const filter = userId ? `user_id=eq.${userId}` : null;
  // One channel per caller (2026-12-20): an agent page reads the dashboard from its tabs, its panel and its page at
  // once, and Supabase hands a same-named channel back already subscribed, so the second caller's `.on` threw and the
  // whole screen fell to "Something went wrong".
  const scope = `dashboard-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  useLive("approvals", filter, () => void load(), realtime, false, scope);
  useLive("work_order_events", filter, () => void load(), realtime && state.live.log, false, scope);

  const ready = state.status === "ready" ? state : null;
  const queue = ready?.data.queue;
  const nodes = ready?.data.team.nodes;

  // Every count on screen (rail badge, tab bar, headline, node chips) comes from this one queue.
  useEffect(() => {
    if (!queue || !nodes) return;
    // The rail marks only the departments it draws; `sales` is still a stored department but no longer one of them.
    const stuck = nodes
      .filter((node) => node.state === "stuck")
      .map((node) => node.department)
      .filter((department): department is DepartmentName => department !== "sales");
    reportQueue(queue.filter((card) => card.status === "waiting").length, stuck);
  }, [queue, nodes, reportQueue]);

  const decideCard = useCallback(
    async (card: ApprovalCard, decision: Decision): Promise<boolean> => {
      if (state.status !== "ready") return false;
      const before = state;
      const sample = !before.live.queue;
      const line = {
        id: `you-${card.id}-${Date.now()}`,
        at: new Date().toISOString(),
        who: "you" as const,
        text: decision.action === "approve" || decision.action === "edit" || decision.action === "replied" || decision.action === "posted_self" ? approvedLine(card) : `You set aside: ${card.title}`.slice(0, 200),
      };
      epoch.current += 1;
      // The card decided may be newer than the queue's (a photo raised it again): both are the same post, so both go.
      const subject = cardSubject(card);
      const ids = new Set([card.id, ...before.data.queue.filter((c) => cardSubject(c) === subject).map((c) => c.id)]);
      // Today counts the decision at once: the row leaves and "N of M done" moves; the reload brings the server's rows.
      const today = before.data.today;
      const decidedRow = today.rows.some((row) => row.action.type === "card" && ids.has(row.action.approvalId));
      const nextToday = decidedRow
        ? { ...today, rows: today.rows.filter((row) => !(row.action.type === "card" && ids.has(row.action.approvalId))), done: today.done + 1 }
        : today;
      setState({ ...before, data: { ...before.data, today: nextToday, queue: before.data.queue.filter((c) => !ids.has(c.id)), log: [line, ...before.data.log].slice(0, 50) } });
      try {
        await decide(card, decision, sample);
        toast(decidedMessage(card, decision, sample));
        if (!sample) void load();
        return true;
      } catch (error) {
        epoch.current += 1;
        // Put the card back where it was; other cards may have moved meanwhile, so restore the card, not the snapshot.
        setState((current) => {
          if (current.status !== "ready") return current;
          const queue = [...current.data.queue];
          if (!queue.some((c) => cardSubject(c) === subject)) {
            const index = before.data.queue.findIndex((c) => ids.has(c.id));
            queue.splice(Math.min(Math.max(0, index), queue.length), 0, card);
          }
          // Today: put back only the row this decision took out, into what is on screen now (a reload may have
          // brought new rows meanwhile).
          const removed = before.data.today.rows.find((row) => row.action.type === "card" && ids.has(row.action.approvalId));
          const shown = current.data.today;
          const today =
            removed && !shown.rows.some((row) => row.id === removed.id)
              ? { ...shown, rows: [removed, ...shown.rows].slice(0, 5), done: Math.max(0, shown.done - 1) }
              : shown;
          return { ...current, data: { ...current.data, today, queue, log: current.data.log.filter((event) => event.id !== line.id) } };
        });
        if (isPlanRequired(error)) {
          setPlanSheet(true);
          return false;
        }
        toast(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
        // A changed or already decided card: read the queue again so the founder sees what is true now.
        if (error instanceof ApiError && error.status !== 0) void load();
        return false;
      }
    },
    [state, toast, load],
  );

  const setPausedAt = useCallback((pausedAt: string | null) => {
    setState((current) => (current.status === "ready" ? { ...current, data: { ...current.data, cmo: { ...current.data.cmo, pausedAt } } } : current));
  }, []);

  /** Waiting cards per department, from the queue on screen, so the chips move with every decision. */
  const waiting = useCallback(
    (department: Department) => (queue ? queue.filter((card) => card.status === "waiting" && card.department === department).length : 0),
    [queue],
  );

  const closePlanSheet = useCallback(() => setPlanSheet(false), []);

  return { state, decideCard, waiting, setPausedAt, reload: load, planSheet, closePlanSheet };
}
