import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { parsePlanUsage, type PlanUsage } from "@/lib/billing/usage";
import { cmoPending } from "@/lib/cmo/pending";
import { postPlanAsks } from "@/lib/cmo/plan-asks";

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
  /** The fair-use bar (wave 2). An unreadable row reads as free: the RPC still refuses a paused scan on its own. */
  usage: PlanUsage;
  /** Post > Plan still waits on the founder's two answers: the shell shows one reminder a day. */
  post_plan_asks: boolean;
};

/**
 * Account summary đọc một snapshot database gồm credit, plan và quota UTC.
 */
export const GET = withApi({}, async ({ supabase }) => {
  const [summary, pending, usage, asks] = await Promise.all([
    rpcOrThrow<Omit<AccountSummary, "cmo_pending" | "usage" | "post_plan_asks">>(supabase, "account_summary", {}),
    cmoPending(supabase),
    supabase.rpc("plan_usage"),
    postPlanAsks(supabase),
  ]);
  return { ...summary, cmo_pending: pending, usage: parsePlanUsage(usage.data), post_plan_asks: asks } satisfies AccountSummary;
});
