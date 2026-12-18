import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentPage } from "@/components/today/AgentPage";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import { requireUiV2 } from "@/lib/screens/flag";

export const dynamic = "force-dynamic";

/** One channel agent's page: the Feed's cards link here, and every switch of that agent lives here. */
export async function generateMetadata({ params }: { params: Promise<{ channel: string }> }): Promise<Metadata> {
  const { channel } = await params;
  const known = (AGENT_CHANNELS as readonly string[]).includes(channel);
  return { title: known ? PLATFORM_LABEL[channel as AgentChannel] : "Agent" };
}

export default async function ChannelAgentPage({ params }: { params: Promise<{ channel: string }> }) {
  requireUiV2();
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <AgentPage channel={channel as AgentChannel} />;
}
