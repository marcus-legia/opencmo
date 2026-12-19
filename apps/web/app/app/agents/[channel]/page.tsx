import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentWriter } from "@/components/today/AgentWriter";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Drafts" };

/** The agent's first tab: this channel's drafts, the shared core post among them. */
export default async function AgentDraftsPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <AgentWriter channel={channel as AgentChannel} />;
}
