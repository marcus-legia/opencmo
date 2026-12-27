import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import type { SupabaseClient } from "@/lib/api/handler";
import { watchLive } from "@/lib/watch/flag";

export const dynamic = "force-dynamic";

/** What the founder keeps in mind about one person. Only they read it: no email is written from it. */
function person(raw: { id?: string | string[] }): string {
  const id = z.uuid().safeParse(raw.id);
  if (!watchLive() || !id.success) throw new ApiError(404, "That person is no longer on your list.");
  return id.data;
}

async function list(supabase: SupabaseClient, userId: string, id: string) {
  const { data, error } = await supabase.from("outreach_notes").select("id, body, via, created_at").eq("user_id", userId).eq("person_id", id).order("created_at", { ascending: false }).limit(100);
  if (error) throw new ApiError(503, "Could not read your notes. Try again.");
  return { notes: ((data ?? []) as { id: string; body: string; via: "app" | "claude"; created_at: string }[]).map((n) => ({ id: n.id, body: n.body, via: n.via, at: n.created_at })) };
}

export const GET = withApi({}, async ({ supabase, user, params }) => list(supabase, user.id, person(params)));

export const POST = withApi(
  { body: z.object({ body: z.string().trim().min(1).max(1000) }), rateLimit: { bucket: "composer", limit: 120, windowSeconds: 3600 } },
  async ({ supabase, user, params, body }) => {
    const id = person(params);
    await rpcOrThrow(supabase, "outreach_note_add", { p_person: id, p_body: body.body });
    return list(supabase, user.id, id);
  },
);

export const DELETE = withApi(
  { body: z.object({ note: z.uuid() }), rateLimit: { bucket: "composer", limit: 120, windowSeconds: 3600 } },
  async ({ supabase, user, params, body }) => {
    const id = person(params);
    await rpcOrThrow(supabase, "outreach_note_remove", { p_note: body.note });
    return list(supabase, user.id, id);
  },
);
