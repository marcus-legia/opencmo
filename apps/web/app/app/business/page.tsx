import { Suspense } from "react";
import type { Metadata } from "next";

import { BusinessView } from "@/components/today/BusinessView";
import { TodayLoading } from "@/components/today/TodayLoading";
import { loadWeekTopics } from "@/lib/cmo/load-week-topics";
import { requireUiV2 } from "@/lib/screens/flag";
import { createServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Your business" };

export default async function BusinessPage({ searchParams }: { searchParams: Promise<{ d?: string | string[] }> }) {
  requireUiV2();
  // Posts shows how the week is shared over the topics; the other documents need no such read.
  const week = (await searchParams).d === "post_plan" ? await loadWeekTopics(await createServerClient()) : null;
  // The page reads `?d=` (useSearchParams): its own boundary.
  return (
    <Suspense fallback={<TodayLoading label="Loading your documents" />}>
      <BusinessView week={week} />
    </Suspense>
  );
}
