import "server-only";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, type SupabaseClient } from "@/lib/api/handler";
import { wakeWorker } from "@/lib/modal";
import { addedText, readAdded } from "@/lib/outreach/book";

import { addNoteOf, readSignals } from "./view";

/** A competitor's customer goes on the founder's own list the way any business they add does: same checks, same price. */
export async function addWatched(supabase: SupabaseClient, userId: string, customer: string): Promise<void> {
  const { data, error } = await supabase.from("competitor_customers").select("name, site, email, signals").eq("id", customer).eq("user_id", userId).is("hidden_at", null)
    .maybeSingle<{ name: string; site: string | null; email: string | null; signals: unknown }>();
  if (error) throw new ApiError(503, "Could not read that business. Try again.");
  if (!data?.site) throw new ApiError(404, "That business is no longer on this list.");
  const { task, people } = readAdded(await rpcOrThrow<unknown>(supabase, "outreach_people_add", {
    p_people: [{ website: data.site, name: data.name, note: addNoteOf(readSignals(data.signals)), ...(data.email ? { email: data.email } : {}) }],
  }));
  if (task) await wakeWorker({ task_id: task });
  const status = people[0]?.status ?? "invalid";
  if (status !== "added") throw new ApiError(422, `${addedText({ status })}.`);
}
