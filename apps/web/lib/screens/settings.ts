/**
 * S12 Settings (`Settings.dc.html`).
 */

import { z } from "zod";

import { DIGEST_DAYS } from "../cmo/digest";
import { AccountSchema, CmoStateSchema, iso } from "./common";

/** Bounds of the weekly credit budget; `save_cmo_settings` enforces the same (brain plan W1-1). */
export const BUDGET_MIN = 0;
/** In credit units (1,000 to a credit), as `profiles.weekly_credit_budget` is: 1,250 credits a week. */
export const BUDGET_MAX = 1_250_000;

/** Where a post may go out without the founder's Approve, and the review windows on offer (`save_autopilot`). */
export const AUTOPILOT_PLATFORMS = ["x", "threads", "linkedin"] as const;
export const AUTOPILOT_HOURS = [6, 12, 24] as const;

export const AutopilotSchema = z.object({
  platforms: z.array(z.enum(AUTOPILOT_PLATFORMS)),
  hours: z.union(AUTOPILOT_HOURS.map((h) => z.literal(h))),
  /** Why autopilot turned itself off for a platform, until the founder saves again. */
  note: z.string().max(200).nullable(),
  /** Off from the top bar (`set_autopilot_paused`): nothing counts down, and `platforms` is kept for the way back. */
  paused: z.boolean(),
});
export type Autopilot = z.infer<typeof AutopilotSchema>;

export const EmailLogEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(["digest", "weekly", "push", "expiring", "welcome"]),
  /** The founder's local date the email was for. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["sent", "skipped"]),
  /** Null on a skipped morning. */
  subject: z.string().max(200).nullable(),
  /** What the email named ("1 reply · 6 emails to read"), or why a morning was skipped (`emailLogLine`). */
  line: z.string().max(200).nullable(),
  at: iso,
});
export type EmailLogEntry = z.infer<typeof EmailLogEntrySchema>;

/** The counts of a logged email, in the order it shows them. `people`: emails from before the Email agent. */
const LOG_COUNTS: readonly (readonly [string, string, string])[] = [
  ["won", "customer won", "customers won"],
  ["replied", "person wrote back", "people wrote back"],
  ["sent", "email sent", "emails sent"],
  ["replies", "reply", "replies"],
  ["emails", "email to read", "emails to read"],
  ["people", "person asking", "people asking"],
  ["followUps", "follow-up", "follow-ups"],
  ["posts", "post", "posts"],
];

/** `email_log.summary` as one line; what counts zero is left out. */
export function emailLogLine(summary: unknown): string | null {
  if (!summary || typeof summary !== "object") return null;
  const s = summary as Record<string, unknown>;
  if (typeof s.note === "string" && s.note) return s.note.slice(0, 200);
  const parts = LOG_COUNTS.flatMap(([key, one, many]) => {
    const n = s[key];
    return typeof n === "number" && Number.isFinite(n) && n >= 1 ? [`${Math.floor(n)} ${Math.floor(n) === 1 ? one : many}`] : [];
  });
  return parts.length ? parts.join(" · ") : null;
}

export const SettingsScreenSchema = z.object({
  accounts: z.array(AccountSchema),
  cmo: CmoStateSchema,
  weeklyCreditBudget: z.number().int().min(BUDGET_MIN).max(BUDGET_MAX),
  /** IANA name, for example `Asia/Ho_Chi_Minh`. */
  timezone: z.string().max(64),
  /** True while the time zone follows the founder's device; false once they chose one. */
  timezoneAuto: z.boolean(),
  /** Local hour of the morning digest, 0–23; null = off. */
  digestHour: z.number().int().min(0).max(23).nullable(),
  /** Which days the morning email comes (`profiles.digest_days`). */
  digestDays: z.enum(DIGEST_DAYS),
  /** Emails sent and mornings skipped in the last 14 days, newest first (`my_email_log`). */
  emailLog: z.array(EmailLogEntrySchema).max(30),
  plan: z.object({ name: z.string().max(40), credits: z.number().int().nullable() }),
  autopilot: AutopilotSchema,
});
export type SettingsScreen = z.infer<typeof SettingsScreenSchema>;
