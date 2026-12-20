"use client";

import { useSelectedLayoutSegment } from "next/navigation";

import type { AgentChannel } from "@/lib/cmo/agent-flags";

import { AgentPage } from "./AgentPage";

/**
 * The control panel at the head of the right column on every tab of a channel agent (owner, 2026-12-20; spec 17/12
 * §3.2). The Settings tab is the full version of the same panel, so there it is not repeated.
 */
export function AgentSide({ channel }: { channel: AgentChannel }) {
  if (useSelectedLayoutSegment() === "settings") return null;
  return (
    <aside className="sticky top-0 @max-[860px]:static" aria-label="This agent's controls">
      <AgentPage channel={channel} compact />
    </aside>
  );
}
