/**
 * One core post goes to several channels (owner, 2026-12-17: one story a day, the channels say it their own way).
 * On a channel agent's page that post is the same card the other channels show, so it says so in a line: without
 * it a founder reads two cards on two pages as two posts and writes a second one by hand.
 */
import { PLATFORM_LABEL } from "@/lib/screens/common";

/** "The same post also goes to X, LinkedIn and Facebook." — `null` when this channel is the only one. */
export function alsoGoesTo(targets: readonly string[], channel: string): string | null {
  if (!targets.includes(channel)) return null;
  const label = (p: string) => (PLATFORM_LABEL as Record<string, string | undefined>)[p] ?? p;
  const others = [...new Set(targets)].filter((t) => t !== channel).map(label);
  if (!others.length) return null;
  const list = others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]}`;
  return `The same post also goes to ${list}.`;
}
