import type { Metadata } from "next";

import { BillingScreen } from "@/components/billing/BillingScreen";
import { parseCreditHistory, parseWallet, UNKNOWN_WALLET, type WorkPrice } from "@/lib/billing/credits";
import { parsePayments } from "@/lib/billing/payments";
import { postsPerDay } from "@/lib/cmo/read-posting-plan";
import { createServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Billing" };

/**
 * Billing (owner, 2026-12-23): credits, no plans. `app/app/layout.tsx` already checked the session; every read here is
 * under RLS or a function that answers for the signed-in founder only. Prices come from `work_prices`, never from code.
 */
export default async function BillingPage() {
  const supabase = await createServerClient();
  const [{ data: wallet }, { data: history }, { data: prices }, { data: payments }, { data: profile }, posts] = await Promise.all([
    supabase.rpc("my_credits"),
    supabase.rpc("my_credit_history", { p_limit: 100 }),
    supabase.rpc("price_list"),
    supabase.rpc("my_payments"),
    supabase.from("profiles").select("creem_customer_id").maybeSingle<{ creem_customer_id: string | null }>(),
    postsPerDay(supabase).catch(() => 0),
  ]);
  return (
    <BillingScreen
      wallet={parseWallet(wallet) ?? UNKNOWN_WALLET}
      postsPerDay={posts}
      history={parseCreditHistory(history)}
      prices={(prices ?? []) as WorkPrice[]}
      payments={parsePayments(payments)}
      hasPortal={Boolean(profile?.creem_customer_id)}
    />
  );
}
