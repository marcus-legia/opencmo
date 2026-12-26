import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { CmoView } from "@/components/cmo/CmoView";
import { CmoWorkspace } from "@/components/cmo/workspace/CmoWorkspace";
import { TodayLoading } from "@/components/today/TodayLoading";
import { Feed } from "@/components/today/Feed";
import { UI_V2 } from "@/lib/screens/flag";
import { loadWorkspace } from "@/lib/cmo/load-workspace";
import { DOCUMENT_KINDS } from "@/lib/cmo/documents";
import { loadCmoState } from "@/lib/cmo/state";
import { createServerClient } from "@/lib/supabase/server";
import { currentUser } from "@/lib/supabase/user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Feed" };

type Params = { site?: string; url?: string; source?: string; count?: string; length?: string };

/**
 * The home page after sign-in = AI CMO. Without documents it is onboarding (enter a website);
 * with them, the 4-column workspace.
 *
 * Old clip-making links (`/app?url=…`, `?source=upload`) land on the editor's Upload tab. A link
 * is never imported, so `url` is dropped.
 */
export default async function CmoHome({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  if (params.url || params.source || params.count || params.length) {
    redirect("/app/editor?panel=upload");
  }

  const supabase = await createServerClient();
  const user = await currentUser();
  const site = typeof params.site === "string" ? params.site.slice(0, 300) : "";

  // A new account goes to Setup, and from there to the Feed while its first run still works: the results arrive here
  // (`SetupProgress`). A run that failed leaves no documents, so it goes back to Setup, which says why.
  if (UI_V2) {
    // Only whether a document exists: the feed reads its own data on the client, so the bodies are not read here.
    const { data: any } = await supabase.from("marketing_documents").select("id").in("kind", DOCUMENT_KINDS).limit(1);
    if (!any?.length) {
      const { data: run } = await supabase
        .from("cmo_runs")
        .select("id")
        .eq("kind", "onboard")
        .in("status", ["queued", "running"])
        .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString())
        .limit(1);
      if (!run?.length) redirect(site ? `/app/setup?${new URLSearchParams({ site })}` : "/app/setup");
    }
    // The feed and its Context column read `?doc=` (useSearchParams). The route is dynamic, so this rarely suspends;
    // the boundary keeps a static render from turning the whole page client-only, and the frame stays either way.
    return (
      <Suspense fallback={<TodayLoading label="Loading your feed" />}>
        <Feed email={user?.email ?? null} />
      </Suspense>
    );
  }

  const state = await loadCmoState(supabase);
  if (Object.keys(state.documents).length === 0) return <CmoView initial={state} site={site} />;
  return <CmoWorkspace initial={await loadWorkspace(supabase)} />;
}

