/**
 * S2 Dashboard (`Main.dc.html`, `DashboardPhone.dc.html`): week strip, team graph, live log, results,
 * going out today, and the only approval queue.
 */

import { z } from "zod";

import { AGENT_CHANNELS } from "../cmo/agent-flags";

import { TODAY_MAX_ROWS, TODAY_PLATFORMS, TODAY_REASONS } from "../cmo/today";

import { ApprovalCardSchema } from "./approval-card";
import { CmoStateSchema, CreditsSchema, DepartmentSchema, LogLineSchema, SlotStatusSchema, WhereSchema, iso } from "./common";

/** One row of Today (CMO review 3, 1.1); built by `buildToday` in `lib/cmo/today.ts`. */
export const TodayRowSchema = z.object({
  id: z.string().max(80),
  reason: z.enum(TODAY_REASONS),
  level: z.enum(["critical", "high", "normal"]),
  title: z.string().max(300),
  detail: z.string().max(400).nullable(),
  department: DepartmentSchema,
  platform: z.enum(TODAY_PLATFORMS).nullable(),
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("card"), approvalId: z.string(), label: z.string().max(60) }),
    z.object({ type: z.literal("chat"), prompt: z.string().max(300), label: z.string().max(60) }),
    // Only pages of the app: a row never sends the founder off-site.
    z.object({ type: z.literal("link"), href: z.string().regex(/^\/app(?:[/?#]|$)/).max(200), label: z.string().max(60) }),
  ]),
});
export type TodayRowData = z.infer<typeof TodayRowSchema>;

/** Today: at most five rows, "N of M done today" and "N more waiting". */
export const TodaySchema = z.object({
  rows: z.array(TodayRowSchema).max(TODAY_MAX_ROWS),
  done: z.number().int().min(0),
  total: z.number().int().min(0),
  more: z.number().int().min(0),
  email: z.object({ toAnswer: z.number().int().min(0), ready: z.number().int().min(0) }).optional(),
});
export type TodayData = z.infer<typeof TodaySchema>;

export const WeekStripSchema = z.object({
  /** The approved goal of this week; null before the founder approves one. */
  goal: z.string().max(200).nullable(),
  deliverables: z.object({ done: z.number().int().min(0), total: z.number().int().min(0) }),
  /** Departments with a running order, out of the six on the graph. */
  workingNow: z.number().int().min(0).max(6),
  wordsDraftedToday: z.number().int().min(0),
  credits: CreditsSchema,
  /** Posts and video items on this week's calendar (Mon–Sun), with or without a week plan: the "planned" step. */
  itemsThisWeek: z.number().int().min(0).optional(),
  /** Cards held past the day's ten new cards: not in the queue, they come in tomorrow (or now, from Writer). */
  heldCards: z.number().int().min(0).optional(),
});

/** A node of the team graph. `line` is what it does now ("Rendering shot 9 of 12 · 62%"). */
export const TeamNodeSchema = z.object({
  department: DepartmentSchema.exclude(["brain"]),
  state: z.enum(["working", "idle", "stuck"]),
  line: z.string().max(120),
  /** Cards of this department waiting on the founder; the node's chip. */
  waiting: z.number().int().min(0),
});

/**
 * One channel agent's card on the Feed (owner, 2026-12-17: five cards, and the Feed only reads them — every switch
 * is on the agent's own page). `cadence` is the number as that channel counts: posts a day for the four fast
 * channels, posts a week PER COMMUNITY for Reddit, because that is the unit the communities' rules use.
 */
export const AgentCardSchema = z.object({
  channel: z.enum(AGENT_CHANNELS),
  /** Drafts of this channel waiting on the founder. */
  waiting: z.number().int().min(0),
  /** How the founder knows which account it is: "u/marcus_builds", "@marcusbuilds", "Marcus Le". Null when none. */
  account: z.string().max(60).nullable(),
  /** `off` means it cannot run at all (no account, and for Facebook no Page), whatever the switch says. */
  state: z.enum(["active", "paused", "off"]),
  /** Posts a day; null for Reddit, which counts by week. */
  perDay: z.number().int().min(0).max(10).nullable(),
  /** Posts a week in one community; null for every channel but Reddit. */
  perWeekPerSub: z.number().int().min(0).max(3).nullable(),
  /** The weekdays that get posts (0 = Sunday), the same for every channel; none for every day, and for Reddit. */
  days: z.array(z.number().int().min(0).max(6)).optional(),
  /** This channel writes its own posts instead of a version of the day's core post. */
  ownPosts: z.boolean(),
});

export type AgentCard = z.infer<typeof AgentCardSchema>;

export const TeamSchema = z.object({
  brain: z.object({
    state: z.enum(["on_track", "stuck", "paused"]),
    /** Open orders the daily check watches. */
    watching: z.number().int().min(0),
    nextCheckAt: iso.nullable(),
  }),
  /** Always the six departments in graph order. */
  // Five since 2026-12-18: Sales was the sixth (`TEAM` in common.ts).
  nodes: z.array(TeamNodeSchema).length(5),
});

/** A row of "Results · last 7 days". A null number means "not reported", never zero. */
export const ResultRowSchema = z.object({
  where: WhereSchema,
  impressions: z.number().int().min(0).nullable(),
  /** Seven days, oldest first; null = the platform sent nothing that day. */
  series: z.array(z.number().int().min(0).nullable()).length(7),
  followers: z.number().int().nullable(),
  best: z.string().max(120).nullable(),
  /** Set when the account stopped sending data: the row shows "reconnect" instead of numbers. */
  noDataSince: iso.nullable(),
});

export const OutTodaySchema = z.object({
  id: z.string(),
  at: iso,
  where: WhereSchema,
  text: z.string().max(300),
  status: SlotStatusSchema,
  /** Why it failed ("reconnect account"), shown with a Fix link. */
  problem: z.string().max(120).nullable(),
  /** The card to open when the time waits on the founder. */
  approvalId: z.string().nullable(),
});

/** The morning digest, shown at the top of the queue (the same content the email carries; `lib/cmo/digest.ts`). */
export const DigestSchema = z.object({
  dateLabel: z.string().max(40),
  waiting: z.array(z.object({ id: z.string(), title: z.string().max(200), department: DepartmentSchema })),
  wentOut: z.array(z.object({ title: z.string().max(200), where: z.string().max(40) })),
  stuck: z.array(z.object({ title: z.string().max(200), department: DepartmentSchema, reason: z.string().max(300) })),
});

export const DashboardScreenSchema = z.object({
  cmo: CmoStateSchema,
  /** The short list at the top; the full queue stays below it as "Everything waiting". */
  today: TodaySchema,
  week: WeekStripSchema,
  team: TeamSchema,
  /** The five channel agents, in the Feed's order (2026-12-17). */
  agents: z.array(AgentCardSchema).max(5),
  /** Newest first; the Dashboard shows five. */
  log: z.array(LogLineSchema).max(50),
  results: z.object({
    rows: z.array(ResultRowSchema),
    /** "Brain used this": how many lessons, and the line that sums them up. */
    brainUsed: z.object({ lessons: z.number().int().min(0), text: z.string().max(300) }).nullable(),
  }),
  outToday: z.array(OutTodaySchema),
  digest: DigestSchema.nullable(),
  /** Cards with status `waiting`, oldest first. Its length is the headline, the rail badge and the chips. */
  queue: z.array(ApprovalCardSchema),
});
export type DashboardScreen = z.infer<typeof DashboardScreenSchema>;
