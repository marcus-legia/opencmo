import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { topUpsOnSale } from "@/lib/billing-catalog";
import { parseWallet, UNKNOWN_WALLET, type TopUpOffer } from "@/lib/billing/credits";
import { postsPerDay } from "@/lib/cmo/read-posting-plan";

export const dynamic = "force-dynamic";

/**
 * What the Add credits sheet shows (owner, 2026-12-23): the amounts on sale from `billing_catalog`, and what this
 * account uses a day, so "how long does $10 last" is answered from its own accounts and schedule.
 */
export const GET = withApi({}, async ({ supabase }) => {
  const [topups, wallet, posts] = await Promise.all([topUpsOnSale(), rpcOrThrow<unknown>(supabase, "my_credits", {}), postsPerDay(supabase)]);
  return { topups, wallet: parseWallet(wallet) ?? UNKNOWN_WALLET, postsPerDay: posts } satisfies TopUpOffer;
});
