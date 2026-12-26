import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { parseWallet, withDays, type Wallet } from "@/lib/billing/credits";
import { cmoPending } from "@/lib/cmo/pending";
import { postPlanAsks } from "@/lib/cmo/plan-asks";
import { postsPerDay } from "@/lib/cmo/read-posting-plan";

export const dynamic = "force-dynamic";

type AccountSummary = {
  credits: number;
  plan: string;
  quota: {
    previews: { used: number; limit: number };
    exports: { used: number; limit: number };
    // Settings vẫn hiển thị storage; giữ field hiện hữu trong hợp đồng route.
    storage: { bytes: number; limit: number; objects: number; objectLimit: number };
  };
  resets_at: string;
  // Settings vẫn dùng hai field này, nên D4 không được làm response hẹp hơn.
  email: string;
  job_hold_credits: number;
  /** Việc CMO chờ duyệt; null khi không đếm được. Shell làm mới nó cùng credit. */
  cmo_pending: number | null;
  /** Balance, reserve and what the account runs; null when it could not be read, and the shell keeps what it had. */
  wallet: Wallet | null;
  /** Post > Plan still waits on the founder's two answers: the shell shows one reminder a day. */
  post_plan_asks: boolean;
};

/**
 * Account summary đọc một snapshot database gồm credit, plan và quota UTC.
 */
export const GET = withApi({}, async ({ supabase }) => {
  const [summary, pending, wallet, asks, posts] = await Promise.all([
    rpcOrThrow<Omit<AccountSummary, "cmo_pending" | "wallet" | "post_plan_asks">>(supabase, "account_summary", {}),
    cmoPending(supabase),
    supabase.rpc("my_credits"),
    postPlanAsks(supabase),
    postsPerDay(supabase).catch(() => null),
  ]);
  return { ...summary, cmo_pending: pending, wallet: withDays(parseWallet(wallet.data), posts), post_plan_asks: asks } satisfies AccountSummary;
});
