import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentPage } from "@/components/today/AgentPage";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Agent settings" };

/** Settings: whether the agent runs, how often it posts, whether it writes its own posts, and its account. */
export default async function AgentSettingsPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <AgentPage channel={channel as AgentChannel} />;
}
