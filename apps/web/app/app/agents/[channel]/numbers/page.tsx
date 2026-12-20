import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AnalyticsView } from "@/components/today/AnalyticsView";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";
import { agentTabs } from "@/lib/cmo/agent-tabs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Numbers" };

/** What this one channel did: the Analytics screen, scoped. The Analytics tab compares the channels with each other. */
export default async function AgentNumbersPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  // Reddit has no Numbers tab (owner, 2026-12-20): its API is closed, so nothing of the founder's posts can be counted.
  if (!agentTabs(channel as AgentChannel).includes("numbers")) notFound();
  return <AnalyticsView platform={channel} />;
}
