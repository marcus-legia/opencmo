import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { AgentSide } from "@/components/today/AgentSide";
import { AgentTabs } from "@/components/today/AgentTabs";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";
import { requireUiV2 } from "@/lib/screens/flag";

/**
 * The frame every tab of a channel agent wears (owner, 2026-12-19): the channel's own head, its row of tabs, and its
 * control panel in the right column (owner, 2026-12-20).
 * An unknown channel is not a page at all, so it 404s here rather than in each tab.
 */
export default async function AgentLayout({ children, params }: { children: ReactNode; params: Promise<{ channel: string }> }) {
  requireUiV2();
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return (
    <main className="flex min-w-0 flex-[999_1_520px] flex-col" data-testid={`agent-${channel}`}>
      <div className="relative mx-auto min-h-0 w-full max-w-[920px] flex-auto overflow-auto px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8 has-[>.ag-work]:max-w-[1240px] has-[>.ag-work]:[container-type:inline-size]">
        <AgentTabs channel={channel as AgentChannel} />
        <div className="ag-work grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
          <div className="min-w-0">{children}</div>
          <AgentSide channel={channel as AgentChannel} />
        </div>
      </div>
    </main>
  );
}
