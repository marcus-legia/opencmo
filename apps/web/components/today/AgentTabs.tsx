"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";

import { useDashboard } from "@/components/dashboard/useDashboard";
import { AGENT_TAB_LABEL, agentTabHref, agentTabs, parseAgentTab } from "@/lib/cmo/agent-tabs";
import type { AgentChannel } from "@/lib/cmo/agent-flags";
import { PLATFORM_LABEL } from "@/lib/screens/common";

import { PageHeader } from "./PageHeader";
import { PlatformBadge } from "./platform-logos";

/**
 * The head of one channel agent's workspace: who this agent is, how it stands, and the row of tabs that holds
 * everything it can do. It lives in `app/app/agents/[channel]/layout.tsx`, so every tab wears it and the founder
 * never leaves the channel to work on the channel.
 */
export function AgentTabs({ channel }: { channel: AgentChannel }) {
  const { state } = useDashboard();
  const data = state.status === "ready" ? state.data : null;
  const agent = data?.agents.find((a) => a.channel === channel) ?? null;
  const current = parseAgentTab(useSelectedLayoutSegment(), channel) ?? "drafts";
  const label = PLATFORM_LABEL[channel];

  return (
    <PageHeader
      title={
        <span className="row" style={{ gap: "var(--sp-3)", alignItems: "center" }}>
          <PlatformBadge platform={channel} size={28} label={label} />
          <span>{label}</span>
        </span>
      }
      status={
        state.status === "loading"
          ? "Loading this agent…"
          : !agent
            ? "This agent could not be read. Refresh to try again."
            : agent.state === "off"
              ? channel === "facebook"
                ? "Off: connect a Facebook Page in Settings and this agent starts writing."
                : "Off: no account is connected yet."
              : `${agent.waiting} ${agent.waiting === 1 ? "draft waits" : "drafts wait"} on you · ${agent.account ?? "no account yet"}`
      }
      actions={
        <Link href="/app" className="ui-btn ui-btn--quiet" data-testid="agent-back">
          Feed
        </Link>
      }
    >
      <nav aria-label={`${label} agent`} className="ui-seg" data-testid="agent-tabs">
        {agentTabs(channel).map((tab) => (
          <Link
            key={tab}
            href={agentTabHref(channel, tab)}
            aria-current={current === tab ? "page" : undefined}
            data-testid={`agent-tab-${tab}`}
            scroll={false}
          >
            {AGENT_TAB_LABEL[tab]}
          </Link>
        ))}
      </nav>
    </PageHeader>
  );
}
