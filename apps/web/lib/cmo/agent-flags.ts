import { z } from "zod";

/**
 * The two switches a founder sets on an agent's own page (owner, 2026-12-17; SQL `set_agent_flags`,
 * `profiles.agents_paused` and `profiles.agents_own_posts`):
 *
 *   paused    — the agent drafts nothing and sends nothing until it is turned back on.
 *   ownPosts  — the agent writes its OWN post from the content plan, instead of rewriting the day's core post.
 *
 * `ownPosts` is off everywhere by default, and that default is the product: one true thing a day, said the way
 * each place says it. The flag is the bridge to a channel with its own voice, turned on one channel at a time.
 *
 * Pure module: the screens, the jobs and the chat tool all read the same two lists.
 */
export const AGENT_CHANNELS = ["x", "threads", "linkedin", "facebook", "reddit"] as const;
export type AgentChannel = (typeof AGENT_CHANNELS)[number];

export type AgentFlags = { paused: readonly AgentChannel[]; ownPosts: readonly AgentChannel[] };

const ChannelsSchema = z.array(z.enum(AGENT_CHANNELS)).catch([]);

/** The flags of a profile row; anything unreadable counts as "nothing set", never as paused. */
export function agentFlags(row: { agents_paused?: unknown; agents_own_posts?: unknown } | null | undefined): AgentFlags {
  return {
    paused: ChannelsSchema.parse(row?.agents_paused ?? []),
    ownPosts: ChannelsSchema.parse(row?.agents_own_posts ?? []),
  };
}

export function isPaused(flags: AgentFlags, channel: string): boolean {
  return (flags.paused as readonly string[]).includes(channel);
}

/** True when this channel writes its own post rather than a version of the day's core post. */
export function writesOwnPosts(flags: AgentFlags, channel: string): boolean {
  return (flags.ownPosts as readonly string[]).includes(channel);
}

/** The channels that are not paused, in the order the Feed shows them. */
export function activeChannels(flags: AgentFlags): AgentChannel[] {
  return AGENT_CHANNELS.filter((c) => !isPaused(flags, c));
}

/** What the Feed's row of cards says above them: "8 drafts waiting · 3 of 5 active". */
export function activeLine(flags: AgentFlags): string {
  return `${activeChannels(flags).length} of ${AGENT_CHANNELS.length} active`;
}
