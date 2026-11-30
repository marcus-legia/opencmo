import { rpcOrThrow, withApi } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

/** The founder finished the setup tour (owner, 2026-11-30): without a plan, the app shows the paywall next. */
export const POST = withApi({}, async ({ supabase }) => {
  const at = await rpcOrThrow<string | null>(supabase, "setup_finish", {});
  return { setupDoneAt: at };
});
