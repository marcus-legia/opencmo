"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";

import { useDashboard } from "@/components/dashboard/useDashboard";
import { Badge } from "@/components/shadcn/badge";
import { cn } from "@/lib/utils";
import { AGENT_TAB_LABEL, agentTabHref, agentTabs, parseAgentTab } from "@/lib/cmo/agent-tabs";
import type { AgentChannel } from "@/lib/cmo/agent-flags";
import { PLATFORM_LABEL } from "@/lib/screens/common";

import { Pill } from "./motion";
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

  const status =
    state.status === "loading"
      ? "Loading this agent…"
      : !agent
        ? "This agent could not be read. Refresh to try again."
        : agent.state === "off"
          ? channel === "facebook"
            ? "Off: connect a Facebook Page in Settings and this agent starts writing."
            : "Off: no account is connected yet."
          : // The count only when something waits: "0 drafts wait on you" says nothing.
            [agent.waiting ? `${agent.waiting} ${agent.waiting === 1 ? "draft waits" : "drafts wait"} on you` : null, agent.account ?? "no account yet"]
              .filter(Boolean)
              .join(" · ");

  return (
    <div className="mb-6 flex flex-col gap-4 max-sm:mb-5">
      <div className="flex min-w-0 items-center gap-3">
          <PlatformBadge platform={channel} size={40} label={label} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-sans text-xl font-semibold tracking-tight text-foreground">{label}</h1>
              {agent ? (
                <Badge variant="outline" className="gap-1.5 text-muted-foreground" data-testid="agent-state">
                  <span className={cn("size-1.5 rounded-full transition-colors", agent.state === "active" ? "bg-success" : agent.state === "paused" ? "bg-warning" : "bg-border")} aria-hidden="true" />
                  {agent.state === "active" ? "Active" : agent.state === "paused" ? "Paused" : "Off"}
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-sm text-muted-foreground max-sm:text-[13px]">{status}</p>
          </div>
      </div>
      <nav
        aria-label={`${label} agent`}
        className="group/pill relative inline-flex h-9 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground [scrollbar-width:none] max-sm:h-10 max-sm:w-full"
        data-testid="agent-tabs"
      >
        <Pill current={`${channel}/${current}`} />
        {agentTabs(channel).map((tab) => (
          <Link
            key={tab}
            href={agentTabHref(channel, tab)}
            aria-current={current === tab ? "page" : undefined}
            data-testid={`agent-tab-${tab}`}
            scroll={false}
            className={cn(
              "relative inline-flex h-full items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors max-sm:flex-auto max-sm:px-1.5 max-sm:text-[13px]",
              "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              current === tab && "bg-background text-foreground shadow-sm group-data-[pill]/pill:bg-transparent group-data-[pill]/pill:shadow-none",
            )}
          >
            {AGENT_TAB_LABEL[tab]}
          </Link>
        ))}
      </nav>
    </div>
  );
}
