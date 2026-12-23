import { parsePlanUsage, type PlanUsage } from "@/lib/billing/usage";
import { cmoPending } from "@/lib/cmo/pending";
import { postPlanAsks } from "@/lib/cmo/plan-asks";
import type { createServerClient } from "@/lib/supabase/server";
import type { SignedInUser } from "@/lib/supabase/user";

type ServerClient = Awaited<ReturnType<typeof createServerClient>>;

export type ShellAccount = {
  credits: number | null;
  plan: string | null;
  email: string | null;
  /** Khoá lọc Realtime cho job đang chạy của chính người này. */
  userId: string | null;
  /** Việc CMO đang chờ duyệt — dòng phụ "N waiting" của Dashboard trên rail. */
  pending: number | null;
  /** The fair-use bar on the v2 top bar (wave 2): a percentage, not a balance. */
  usage: PlanUsage;
  /** When the founder finished the setup tour (hard paywall, owner 2026-11-30); null before. */
  setupDoneAt: string | null;
  /** The time zone everything runs on, and whether the founder chose it themselves (`TimezoneSync`). */
  timezone: { saved: string; chosen: boolean };
  /**
   * Post > Plan still waits on the founder's two answers (2026-12-11). Read here, not only from `/account`: the shell
   * refreshes that endpoint on focus, so a reminder that waited for it would never reach a founder who just lands.
   */
  planAsks: boolean;
};

/**
 * Ba thứ rail và top bar cần: số dư, gói, email.
 *
 * Đọc ở server để chúng có mặt ngay trong HTML đầu tiên — số credit là thứ
 * người dùng liếc vào trước khi bấm "Get clips", và một ô trống nhấp nháy ở đó
 * nói sai chuyện: "hết credit rồi?". Gói quyết định banner "You are on the Free
 * plan" có hiện hay không, nên cũng không được đến muộn.
 *
 * Nhận sẵn `supabase` và `user`: hàm này giờ chỉ được gọi từ `layout.tsx`, nơi
 * auth gate vừa lấy user xong. Tự gọi `getUser()` lần nữa là một vòng nữa tới
 * Auth cho một thứ đang nằm ngay trên tay.
 */
export async function shellAccount(
  supabase: ServerClient,
  user: SignedInUser,
): Promise<ShellAccount> {
  const [{ data: balance }, { data: profile }, pending, { data: usage }, planAsks] = await Promise.all([
    supabase.rpc("credit_balance", { p_user_id: user.id }),
    supabase.from("profiles").select("plan, setup_done_at, timezone, timezone_source").eq("id", user.id)
      .maybeSingle<{ plan: string; setup_done_at: string | null; timezone: string; timezone_source: string }>(),
    cmoPending(supabase),
    supabase.rpc("plan_usage"),
    postPlanAsks(supabase),
  ]);

  return {
    credits: typeof balance === "number" ? balance : null,
    plan: profile?.plan ?? "free",
    email: user.email ?? null,
    userId: user.id,
    pending,
    usage: parsePlanUsage(usage),
    setupDoneAt: profile?.setup_done_at ?? null,
    // A profile that could not be read is left alone: `chosen` stops the sync.
    timezone: { saved: profile?.timezone ?? "UTC", chosen: !profile || profile.timezone_source === "founder" },
    planAsks,
  };
}
