/**
 * The tabs of one channel agent's page (owner, 2026-12-19: "ở mỗi page agent phải hoàn toàn đầy đủ toàn bộ feature
 * cho page agent đó, nghĩa là nguyên cái workspace"). Before this, the agent page was a table of contents: three
 * switches and four links out, one of them back to the all-channel Post page it was meant to replace.
 *
 * They are real routes under `app/app/agents/[channel]/`, not a query parameter. That keeps Rules a server
 * component reading `subreddit_rules` directly, and deep links and the back button work with no state of ours.
 */
import type { AgentChannel } from "./agent-flags";

export type AgentTab = "drafts" | "composer" | "calendar" | "numbers" | "settings" | "rules";

/** The five every channel has, in the order a founder works through them. */
const EVERY_CHANNEL = ["drafts", "composer", "calendar", "numbers", "settings"] as const satisfies readonly AgentTab[];

export const AGENT_TAB_LABEL: Record<AgentTab, string> = {
  drafts: "Drafts",
  composer: "Composer",
  calendar: "Calendar",
  numbers: "Numbers",
  settings: "Settings",
  rules: "Rules",
};

/**
 * Only Reddit has community rules to read, so only Reddit has the tab. And Reddit has no Numbers (owner, 2026-12-20):
 * Reddit closed its API, so there is nothing of the founder's posts to count there.
 */
export function agentTabs(channel: AgentChannel): readonly AgentTab[] {
  return channel === "reddit" ? [...EVERY_CHANNEL.filter((tab) => tab !== "numbers"), "rules"] : EVERY_CHANNEL;
}

/** Drafts is the agent page itself, so it has no segment of its own. */
export function agentTabHref(channel: AgentChannel, tab: AgentTab): string {
  return tab === "drafts" ? `/app/agents/${channel}` : `/app/agents/${channel}/${tab}`;
}

/** The tab a layout segment names: `null` is the page itself (Drafts), an unknown segment is no tab of ours. */
export function parseAgentTab(segment: string | null, channel: AgentChannel): AgentTab | null {
  if (segment === null) return "drafts";
  return (agentTabs(channel) as readonly string[]).includes(segment) ? (segment as AgentTab) : null;
}
