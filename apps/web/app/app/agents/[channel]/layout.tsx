import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { AgentTabs } from "@/components/today/AgentTabs";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";
import { requireUiV2 } from "@/lib/screens/flag";

/**
 * The frame every tab of a channel agent wears (owner, 2026-12-19): the channel's own head and its row of tabs.
 * An unknown channel is not a page at all, so it 404s here rather than in each tab.
 */
export default async function AgentLayout({ children, params }: { children: ReactNode; params: Promise<{ channel: string }> }) {
  requireUiV2();
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return (
    <main className="mid" data-testid={`agent-${channel}`}>
      <div className="fd-page">
        <AgentTabs channel={channel as AgentChannel} />
        {children}
      </div>
    </main>
  );
}
