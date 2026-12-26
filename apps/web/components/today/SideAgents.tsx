"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Icon } from "@/components/icons";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/shadcn/sidebar";
import { AGENT_CHANNELS } from "@/lib/cmo/agent-flags";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import type { AgentCard } from "@/lib/screens/dashboard";
import { cn } from "@/lib/utils";

import { Count } from "./motion";
import { SIDE_HINT } from "./frame";
import { PlatformBadge } from "./platform-logos";

const TILE = "transition-transform duration-200 group-hover/menu-item:scale-108 motion-reduce:transform-none motion-reduce:transition-none";

/** Why an agent is not running, in the words its Feed tile uses; null while it runs. */
function idleWord(agent: AgentCard): string | null {
  if (agent.state === "paused") return "Paused";
  if (agent.state === "off") return agent.channel === "facebook" ? "Needs a Page" : "Connect";
  return null;
}

/**
 * The agents, one press from any page: Email first (owner, 2026-12-26), then the five that write posts, each with its
 * platform's own mark, whether it runs and what waits on the user. Only Email's count is loud, because a person is
 * waiting for that answer. The names show at once; states and counts arrive with the dashboard read.
 */
export function SideAgents({ agents, email, onNavigate }: { agents: AgentCard[]; email: { toAnswer: number; ready: number } | null; onNavigate?: () => void }) {
  const pathname = usePathname() ?? "";
  const at = (id: string) => pathname === `/app/agents/${id}` || pathname.startsWith(`/app/agents/${id}/`);
  return (
    <SidebarGroup data-testid="context-agents">
      <SidebarGroupLabel asChild>
        <h2>Agents</h2>
      </SidebarGroupLabel>
      <nav aria-label="Agents">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" isActive={at("email")} className="mb-1 h-14 rounded-lg border border-transparent bg-brand-wash hover:border-brand/40 hover:bg-brand-wash data-[active=true]:border-brand/60 data-[active=true]:bg-brand-wash data-[active=true]:text-foreground">
              <Link href="/app/agents/email" onClick={onNavigate} data-testid="context-agent-email">
                <span className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-brand text-brand-foreground", TILE)}>
                  <Icon name="mail" size={17} />
                </span>
                <span className="flex min-w-0 flex-auto flex-col">
                  <span className="truncate font-semibold">Email</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{email?.ready ? `${email.ready} ready to send` : "Finds your next clients"}</span>
                </span>
                {email?.toAnswer ? (
                  <SidebarMenuBadge className="bg-brand font-semibold text-brand-foreground">
                    <Count value={email.toAnswer} />
                    <span className="sr-only"> to answer</span>
                  </SidebarMenuBadge>
                ) : null}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {AGENT_CHANNELS.map((channel) => {
            const agent = agents.find((a) => a.channel === channel);
            const idle = agent ? idleWord(agent) : null;
            return (
              <SidebarMenuItem key={channel}>
                <SidebarMenuButton asChild isActive={at(channel)}>
                  <Link href={`/app/agents/${channel}`} onClick={onNavigate} title={agent?.account ?? undefined} data-state={agent?.state} data-testid={`context-agent-${channel}`}>
                    <span className="flex w-8 shrink-0 justify-center">
                      <span className={cn("relative inline-flex", TILE)}>
                        <PlatformBadge platform={channel} size={22} dim={idle !== null} />
                        {agent?.state === "active" ? <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-success ring-2 ring-card" aria-hidden="true" /> : null}
                      </span>
                    </span>
                    <span className={cn("shrink-0", idle && !at(channel) && "text-muted-foreground")}>{PLATFORM_LABEL[channel]}</span>
                    {idle ? <span className={SIDE_HINT}>{idle}</span> : agent ? <span className="sr-only">On</span> : null}
                    {agent?.waiting ? (
                      <SidebarMenuBadge className={idle ? undefined : "ml-auto"}>
                        <Count value={agent.waiting} />
                        <span className="sr-only">{agent.waiting === 1 ? " draft waits" : " drafts wait"}</span>
                      </SidebarMenuBadge>
                    ) : null}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </nav>
    </SidebarGroup>
  );
}
