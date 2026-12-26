import { parseWallet, UNKNOWN_WALLET, withDays, type Wallet } from "@/lib/billing/credits";
import { cmoPending } from "@/lib/cmo/pending";
import { postPlanAsks } from "@/lib/cmo/plan-asks";
import { postsPerDay } from "@/lib/cmo/read-posting-plan";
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
  /** Credits left, and whether any were ever added: false is demo mode. */
  wallet: Wallet;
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
  const [{ data: balance }, { data: profile }, pending, { data: wallet }, planAsks, posts] = await Promise.all([
    supabase.rpc("credit_balance", { p_user_id: user.id }),
    supabase.from("profiles").select("plan, timezone, timezone_source").eq("id", user.id)
      .maybeSingle<{ plan: string; timezone: string; timezone_source: string }>(),
    cmoPending(supabase),
    supabase.rpc("my_credits"),
    postPlanAsks(supabase),
    postsPerDay(supabase).catch(() => null),
  ]);

  return {
    credits: typeof balance === "number" ? balance : null,
    plan: profile?.plan ?? "free",
    email: user.email ?? null,
    userId: user.id,
    pending,
    wallet: withDays(parseWallet(wallet), posts) ?? UNKNOWN_WALLET,
    // A profile that could not be read is left alone: `chosen` stops the sync.
    timezone: { saved: profile?.timezone ?? "UTC", chosen: !profile || profile.timezone_source === "founder" },
    planAsks,
  };
}
