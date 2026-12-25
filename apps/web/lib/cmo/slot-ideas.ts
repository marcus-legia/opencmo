import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { founderClock } from "@/lib/time-zone";

import { readPillars } from "./jobs/pillar-sources";
import { supabaseStore } from "./jobs/store";
import type { CmoStore, ItemRow } from "./jobs/types";
import { scheduleWeek, shelfOf, storedPlan, type PostSlot } from "./week-schedule";

/** What `cmo_slot_ideas` saves on a post planned without an idea. */
export type SlotIdea = { id: string; idea: string; reason: string; plan: NonNullable<ReturnType<typeof storedPlan>> };

type Reads = Pick<CmoStore, "items" | "documents" | "ingredients" | "latestReview" | "agentFlags">;

/**
 * Ideas for the posts a new count just planned, by the same rules as the week's (`scheduleWeek`). `missing` counts the
 * ones the Library has nothing for. A founder with no content pillars gets none: the draft finds its own on the day.
 */
export async function ideasFor(store: Reads, userId: string, today: string): Promise<{ ideas: SlotIdea[]; missing: number }> {
  const planned = await store.items(userId, { statuses: ["planned"], department: "post", limit: 200 });
  const bare = planned.filter((i) => i.body?.planned_from === "day_fill" && !storedPlan(i.body) && i.day >= today);
  if (!bare.length) return { ideas: [], missing: 0 };
  const pillars = readPillars(await store.documents(userId), { empty: true });
  if (!pillars.length) return { ideas: [], missing: 0 };
  const [rows, review, flags, written] = await Promise.all([
    store.ingredients(userId),
    store.latestReview(userId),
    store.agentFlags(userId),
    store.items(userId, { statuses: ["drafting", "in_review", "approved", "published"], department: "post", limit: 200 }),
  ]);
  const at = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const slots = bare.map((i: ItemRow): PostSlot & { id: string } => ({
    id: i.id,
    day_offset: at(i.day),
    slot: Number(i.body.slot ?? 0),
    targets: Array.isArray(i.body.targets) ? (i.body.targets as string[]) : ["x"],
  }));
  const history = [...written, ...planned.filter((i) => !bare.includes(i))];
  // No business facts: one post in five over a handful of slots says nothing about the week's mix.
  const out = scheduleWeek({ slots, own: flags.ownPosts, pillars, shelf: shelfOf(rows, pillars), review, history, facts: [], today });
  const ideas = out.flatMap((s, i) => (s.plan ? [{ id: slots[i]!.id, idea: s.plan.line, reason: s.reason, plan: s.plan }] : []));
  return { ideas, missing: slots.length - ideas.length };
}

/** The line a founder reads when their Library cannot fill the posts they asked for; null when it can. */
export const missingNote = (n: number): string | null =>
  n > 0 ? `${n} ${n === 1 ? "post has" : "posts have"} no idea yet. Add some in your Library, or wait for Sunday's new ones.` : null;

/**
 * After a change of the posting plan or an agent's switches: the posts it added take their ideas, so the calendar shows
 * them at once. Never fails the save: a post left without one finds its idea on the morning it is written.
 */
export async function fillSlotIdeas(userId: string, now = new Date()): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("profiles").select("timezone").eq("id", userId).maybeSingle<{ timezone: string | null }>();
    const { ideas, missing } = await ideasFor(supabaseStore(admin), userId, founderClock(now, data?.timezone).today);
    if (ideas.length) {
      const { error } = await admin.rpc("cmo_slot_ideas", { p_user: userId, p_items: ideas });
      if (error) throw new Error(`cmo_slot_ideas: ${error.message}`);
    }
    return missingNote(missing);
  } catch (error) {
    console.error("[cmo] ideas not given to the new posts", error instanceof Error ? error.message : error);
    return null;
  }
}
