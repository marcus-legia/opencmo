import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { lineTabs } from "@/components/shadcn/classes";
import { HookLibrary } from "@/components/today/HookLibrary";
import { IngredientLibrary } from "@/components/today/IngredientLibrary";
import { PageHeader } from "@/components/today/PageHeader";
import { SAMPLE_INGREDIENTS, SAMPLE_PILLARS } from "@/components/today/ingredient-samples";
import { shelfName, type Ingredient } from "@/lib/cmo/ingredients";
import { requireUiV2 } from "@/lib/screens/flag";
import { createServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Library" };

const PANE: Record<string, string> = { business: "product", brand: "brand", voice: "voice", skills: "skills" };
const DOCUMENTS = new Set(["product", "strategy", "competitors", "post_plan", "brand"]);

/** The founder's pillars, and the ideas on them that no post has used yet. */
async function readShelves(): Promise<{ pillars: string[]; rows: Ingredient[] }> {
  const supabase = await createServerClient();
  const [plan, stock] = await Promise.all([
    supabase.from("marketing_documents_latest").select("body").eq("kind", "post_plan").maybeSingle<{ body: { pillars?: unknown } }>(),
    supabase
      .from("ingredients")
      .select("id, pillar, line, kind, quote, url, place, score, origin, status, pinned, used_at, created_at")
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(500)
      .returns<Ingredient[]>(),
  ]);
  // An empty page would say "No pillars yet" to a founder who has three: the error page offers to try again.
  if (plan.error || stock.error) throw new Error(`library: ${(plan.error ?? stock.error)!.message}`);
  const raw = plan.data?.body?.pillars;
  const names = (Array.isArray(raw) ? raw : []).map((p: unknown) => shelfName((p as { name?: unknown } | null)?.name)).filter(Boolean);
  return { pillars: [...new Set(names)], rows: stock.data ?? [] };
}

/**
 * The Library (owner, 2026-12-23): the ideas posts teach, on the shelves of the content pillars, and in a second tab
 * the openings and formats they are written in. Its older parts (the documents, the Brand Kit, Voice, Skills) are
 * panes of the Context drawer over the feed; old links (`?tab=`, `?edit=<document>`) still land there.
 */
export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ tab?: string; edit?: string; sample?: string; view?: string }> }) {
  requireUiV2();
  const { tab, edit, sample, view } = await searchParams;
  // Sample data (`?sample=1`) follows the founder to the pane.
  const isSample = sample === "1";
  const more = isSample ? "&sample=1" : "";
  if (edit && DOCUMENTS.has(edit)) redirect(`/app?doc=${edit}&edit=1${more}`);
  if (tab) redirect(`/app?doc=${PANE[tab] ?? "product"}${more}`);
  const hooks = view === "hooks";
  const shelves = hooks ? null : isSample ? { pillars: SAMPLE_PILLARS, rows: SAMPLE_INGREDIENTS } : await readShelves();
  return (
    <main className="@container/uip relative mx-auto grid min-h-0 w-full max-w-[920px] flex-auto content-start gap-4 overflow-auto px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8" data-testid="library">
      <PageHeader title="Library" className="mb-0 max-sm:mb-0">
        <nav className={lineTabs} aria-label="Library">
          <Link href={`/app/library${isSample ? "?sample=1" : ""}`} aria-current={hooks ? undefined : "page"}>
            Post ideas
          </Link>
          <Link href={`/app/library?view=hooks${more}`} aria-current={hooks ? "page" : undefined}>
            Templates
          </Link>
        </nav>
      </PageHeader>
      {shelves ? <IngredientLibrary pillars={shelves.pillars} rows={shelves.rows} sample={isSample} /> : <HookLibrary />}
    </main>
  );
}
