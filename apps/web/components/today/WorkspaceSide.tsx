"use client";

import { useLive } from "@/components/clipping/useLive";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { useScreen } from "@/components/screens/useScreen";
import { Sash } from "@/components/shell-v2/Sash";

import { ContextColumn } from "./ContextColumn";
import { LEFT, useTodayColumns } from "./columns";

/**
 * The left of the one working screen: the Context column and its sash. The shell draws it beside every view (Feed,
 * Calendar, Sales, Analytics), so what the CMO knows about the business stays in place while the centre changes.
 * The week's goal comes from the dashboard read the feed makes too (one request, shared), and so do
 * the agents' states and counts; a draft decided on any page changes `approvals`, which reads them again.
 */
export function WorkspaceSide({ onClose }: { onClose?: () => void }) {
  const [dash, reload] = useScreen("dashboard");
  const { userId } = useShellAccount();
  useLive("approvals", userId ? `user_id=eq.${userId}` : null, reload, dash.status === "ready" && dash.live.queue, false, "side");
  const sides = useTodayColumns();
  const week = dash.status === "ready" ? dash.data.week : null;
  return (
    <>
      <ContextColumn
        onClose={onClose}
        goal={week ? { text: week.goal, done: week.deliverables.done, total: week.deliverables.total } : null}
        agents={dash.status === "ready" ? dash.data.agents : []}
        email={dash.status === "ready" ? (dash.data.today.email ?? null) : null}
      />
      <Sash
        label="Resize the context column"
        controls="td-context"
        value={sides.columns.left}
        min={LEFT.min}
        max={LEFT.max}
        onLive={(value) => sides.live("left", value)}
        onCommit={(value) => sides.commit("left", value)}
        onReset={() => sides.commit("left", LEFT.base)}
      />
    </>
  );
}
