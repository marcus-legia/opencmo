import "server-only";

import type { SupabaseClient } from "@/lib/api/handler";
import { founderClock, localMonday } from "@/lib/time-zone";

import { shelfName, type Ingredient } from "./ingredients";
import { weekTopics, type WeekItem, type WeekTopics } from "./week-topics";

/** `weekTopics` for the signed-in founder, under RLS. Null when a read fails: the page then leaves the numbers out. */
export async function loadWeekTopics(supabase: SupabaseClient): Promise<WeekTopics | null> {
  // The profile first: the week starts on the founder's Monday.
  const profile = await supabase.from("profiles").select("timezone").maybeSingle<{ timezone: string | null }>();
  const { today } = founderClock(new Date(), profile.data?.timezone);
  const monday = localMonday(Date.parse(`${today}T12:00:00Z`), "UTC");
  const nextMonday = new Date(Date.parse(`${monday}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const [plan, items, shelf] = await Promise.all([
    supabase.from("marketing_documents_latest").select("body").eq("kind", "post_plan").maybeSingle<{ body: { pillars?: unknown } }>(),
    supabase.from("content_items").select("day, status, body").eq("department", "post").in("status", ["planned", "drafting", "in_review", "approved", "published"])
      .gte("day", monday).lt("day", nextMonday).order("day").order("id").limit(200).returns<WeekItem[]>(),
    supabase.from("ingredients").select("id, pillar, line, kind, quote, url, place, score, origin, status, pinned, used_at, created_at").eq("status", "new")
      .order("created_at", { ascending: false }).limit(500).returns<Ingredient[]>(),
  ]);
  const error = profile.error ?? plan.error ?? items.error ?? shelf.error;
  if (error) {
    console.warn(`[cmo] week topics not read: ${error.message}`);
    return null;
  }
  const pillars = plan.data?.body?.pillars;
  const names = (Array.isArray(pillars) ? pillars : []).map((p: unknown) => shelfName((p as { name?: unknown } | null)?.name)).filter(Boolean);
  return weekTopics({ names, items: items.data ?? [], shelf: shelf.data ?? [], today });
}
