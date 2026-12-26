/**
 * Automatic top-ups (2026-12-26, hidden until the owner turns them on), from the hourly schedule. SQL decides who is charged (`auto_topups_claim`: the
 * founder's own line, one a day, never past the month's cap); this asks Creem and writes down the answer. Credits come
 * from Creem's `checkout.completed`, as with any payment.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { chargeSavedCard } from "@/lib/creem";

type Row = { id: string; user_id: string; customer_id: string; product_id: string; cents: number; charge_id: string | null };

/** Returns how many charges were settled. Never throws: the schedule has other work. */
export async function runAutoTopUps(admin: SupabaseClient, charge: typeof chargeSavedCard = chargeSavedCard): Promise<number> {
  let settled = 0;
  try {
    const { data, error } = await admin.rpc("auto_topups_claim", { p_limit: 50 });
    if (error) throw new Error(`auto_topups_claim: ${error.message}`);
    for (const row of (data ?? []) as Row[]) {
      const answer = await charge({ id: row.id, customerId: row.customer_id, productId: row.product_id, cents: row.cents, chargeId: row.charge_id });
      if (!answer) continue;
      const done = await admin.rpc("auto_topup_settle", { p_id: row.id, p_state: answer.state, p_charge_id: answer.chargeId, p_order_id: answer.orderId, p_reason: answer.reason });
      if (done.error) throw new Error(`auto_topup_settle: ${done.error.message}`);
      if (answer.state !== "pending") settled += 1;
    }
  } catch (err) {
    console.error("[billing] automatic top-ups", err instanceof Error ? err.message : err);
  }
  return settled;
}
