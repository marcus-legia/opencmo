import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AnalyticsView } from "@/components/today/AnalyticsView";
import { AGENT_CHANNELS } from "@/lib/cmo/agent-flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Numbers" };

/** What this one channel did: the Analytics screen, scoped. The Analytics tab compares the channels with each other. */
export default async function AgentNumbersPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <AnalyticsView platform={channel} />;
}
