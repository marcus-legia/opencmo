import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Composer } from "@/components/today/Composer";
import { AGENT_CHANNELS } from "@/lib/cmo/agent-flags";
import type { ComposePlatform } from "@/lib/composer/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Composer" };

/** Write one post for this channel by hand, checked against the channel's own rules. */
export default async function AgentComposerPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return <Composer startPlatform={channel as ComposePlatform} embedded />;
}
