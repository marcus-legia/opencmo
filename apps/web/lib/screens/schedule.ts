/**
 * S11 Schedule (`Schedule.dc.html`).
 */

import { z } from "zod";

import { PostingPlanSchema } from "../cmo/posting-plan";

import { AccountSchema, PlatformSchema, SlotStatusSchema, WhereSchema, iso } from "./common";

export const SlotSchema = z.object({
  id: z.string(),
  at: iso,
  where: WhereSchema,
  title: z.string().max(300),
  status: SlotStatusSchema,
  /** "4.1k views", "reconnect". */
  note: z.string().max(80).nullable(),
  approvalId: z.string().nullable(),
  /** The live post, once it went out (P4 C2): the calendar's Posted marker links to it. */
  url: z.url().nullable().optional(),
  /** False when no account is connected for its platform: it never goes out on its own (owner, 2026-11-24). */
  connected: z.boolean().optional(),
});

/**
 * A post on the week plan nobody wrote yet. `title` null: the Library had no idea for it. `at`: the time it is likely to
 * get (SQL `planned_post_times`), null when its day has none left. `writing`: its draft has started, so it stays put.
 */
export const PlannedSchema = z.object({
  id: z.string(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  platforms: z.array(PlatformSchema).min(1),
  title: z.string().max(300).nullable(),
  at: iso.nullable(),
  writing: z.boolean(),
});

export const ScheduleScreenSchema = z.object({
  /** IANA name; every time on the page is shown in it. */
  timezone: z.string().max(64),
  from: iso,
  to: iso,
  slots: z.array(SlotSchema),
  /** From today on (`PlannedSchema`). */
  planned: z.array(PlannedSchema),
  /** The founder has topics to write from: without them no Library fills a post. */
  hasTopics: z.boolean(),
  accounts: z.array(AccountSchema),
  rules: z.array(z.string().max(200)),
  /** The founder's posting plan (`profiles.posting_plan`), else the default for their connected accounts: the planner panel. */
  postingPlan: PostingPlanSchema,
});
export type ScheduleScreen = z.infer<typeof ScheduleScreenSchema>;
