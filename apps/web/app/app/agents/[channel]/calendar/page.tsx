import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CalendarView } from "@/components/today/CalendarView";
import { TodayLoading } from "@/components/today/TodayLoading";
import { AGENT_CHANNELS } from "@/lib/cmo/agent-flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Calendar" };

/** This channel's week. `CalendarView` reads `?from=`, so it gets a Suspense boundary of its own. */
export default async function AgentCalendarPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!(AGENT_CHANNELS as readonly string[]).includes(channel)) notFound();
  return (
    <Suspense fallback={<TodayLoading label="Loading the calendar" />}>
      <CalendarView channel={channel} />
    </Suspense>
  );
}
