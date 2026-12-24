import { TEXT_PLATFORMS, connectedOnly, dayTargets, daysText, type PostingPlan } from "@/lib/cmo/posting-plan";
import type { ScheduleScreen } from "@/lib/screens/schedule";

const TEXT_LABEL: Record<(typeof TEXT_PLATFORMS)[number], string> = { x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook Page" };
const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The plan in one line, from what really runs: only platforms with an account get posts (`connectedOnly`). */
export function planSummary(plan: PostingPlan, accounts: ScheduleScreen["accounts"]): string {
  const on = TEXT_PLATFORMS.filter((id) => accounts.some((a) => a.platform === id && a.status === "connected"));
  const running = connectedOnly(plan, on);
  const n = dayTargets(running).length;
  if (!n) return "nothing is written until a platform is connected";
  const where = listOf(TEXT_PLATFORMS.filter((id) => running.text[id] > 0).map((id) => TEXT_LABEL[id]));
  return `${n} ${n === 1 ? "post" : "posts"} a day on ${where}${plan.days ? `, ${daysText(plan)}` : ""}`;
}
