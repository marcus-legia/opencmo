import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentPage } from "@/components/today/AgentPage";
import { AGENT_CHANNELS, type AgentChannel } from "@/lib/cmo/agent-flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Drafts" };

/** The agent's first tab: what it wrote and is waiting on you. Task 2 puts the drafts here. */
export default async function AgentDraftsPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <AgentPage channel={channel as AgentChannel} />;
}
