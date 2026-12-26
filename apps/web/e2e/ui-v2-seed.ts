import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { state } from "./helpers";

/** What the database counts credits in (`lib/billing/credits.ts`). */
export const UNITS = 1000;

/** The one document that takes a founder past Setup (also seeded by ui-v2-visual.spec.ts for its own founder). */
export const ONBOARDING_DOCUMENT = {
  kind: "product",
  version: 1,
  created_by: "user",
  body: { name: "Ferreto", one_liner: "A customer-finding tool for founders." },
} as const;

/**
 * Demo mode (owner, 2026-12-22): a founder who never topped up reads everything and changes nothing. Specs that test
 * something else give their new founder a top-up first: the account is open (`profiles.plan`) and has `credits`.
 */
export async function givePlan(db: SupabaseClient, userId: string, credits = 50): Promise<void> {
  const open = await db.from("profiles").update({ plan: "starter" }).eq("id", userId);
  const paid = await db.from("credit_ledger").insert({ user_id: userId, delta: credits * UNITS, reason: "Credits added" });
  const error = open.error ?? paid.error;
  if (error) throw new Error(`Could not top the founder up: ${error.message}`);
}

/**
 * The v2 specs need founders past Setup: `/app` sends a founder with no documents to `/app/setup`. One product
 * document is enough; a second run finds it and inserts nothing.
 */
export async function ensureOnboarded(): Promise<void> {
  const { url, service, users } = state();
  const admin = createClient(url, service, { auth: { persistSession: false } });
  for (const user of [users.a, users.b]) {
    const { error } = await admin.from("marketing_documents").upsert(
      { user_id: user.id, ...ONBOARDING_DOCUMENT },
      { onConflict: "user_id,kind,version", ignoreDuplicates: true },
    );
    if (error) throw new Error(`Could not seed a document: ${error.message}`);
  }
}

/**
 * A founder at the end of one cron day of the daily core drafts (core-drafts follow-ups Task 1): plan X 1 + Threads 1 +
 * LinkedIn 1, X and Threads connected, and today's post for the three platforms waiting on its card, filed under its
 * order as the runner files it. `body` replaces parts of the post's body. Inserting the item in review raises its card with a time on X.
 */
export async function seedCoreDraft(body: Record<string, unknown> = {}): Promise<{ user: E2EUser; itemId: string; cardId: string }> {
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const user: E2EUser = { email: `core-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  if (created.error) throw new Error(`Could not create a founder: ${created.error.message}`);
  user.id = created.data.user!.id;
  const must = (r: { error: { message: string } | null }, what: string) => {
    if (r.error) throw new Error(`Could not seed ${what}: ${r.error.message}`);
  };
  must(await db.from("profiles").update({ plan: "starter", timezone: "UTC", credit_balance: 20 * UNITS,
    posting_plan: { text: { x: 1, threads: 1, linkedin: 1, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } }).eq("id", user.id), "the plan");
  must(await db.from("marketing_documents").insert({ user_id: user.id, kind: "product", version: 1, created_by: "user",
    body: { name: "Ferreto", one_liner: "A customer-finding tool for founders." } }), "a document");
  must(await db.rpc("zernio_profile_save", { p_user: user.id, p_profile: `prof-${user.id}` }), "the Zernio profile");
  // All three of the post's targets are connected: since 20270206040000 a post is scheduled only where an account
  // is connected, so an unconnected target would simply get no slot and the three-platform case would not be tested.
  for (const platform of ["x", "threads", "linkedin"]) {
    must(await db.rpc("social_account_save", { p_user: user.id, p_platform: platform, p_handle: "@founder", p_avatar_url: null, p_zernio_account_id: `acc-${platform}-${user.id}` }), platform);
  }
  const week = new Date();
  week.setUTCDate(week.getUTCDate() - ((week.getUTCDay() + 6) % 7));
  const order = await db.from("work_orders").insert({ user_id: user.id, week: week.toISOString().slice(0, 10), kind: "post_draft",
    title: "Today's post", brief: {}, department: "writer", status: "waiting_founder" }).select("id").single();
  must(order, "the order");
  const itemId = randomUUID();
  must(await db.from("content_items").insert({ id: itemId, user_id: user.id, department: "post", platform: "X", day: new Date().toISOString().slice(0, 10),
    idea: "Invoices get paid on the third reminder", status: "in_review",
    body: { text: "Most late invoices are paid after the third reminder, not the first. Send it on day 14.", alternates: [], targets: ["x", "threads", "linkedin"], slot: 0, ...body } }), "the post");
  must(await db.from("deliverables").insert({ user_id: user.id, order_id: order.data!.id, kind: "post", ref_kind: "content_item", ref_id: itemId, status: "waiting_founder" }), "the deliverable");
  const card = await db.from("approvals").select("id").eq("ref_kind", "content_item").eq("ref_id", itemId).eq("status", "waiting").single();
  must(card, "the card");
  return { user, itemId, cardId: card.data!.id };
}
