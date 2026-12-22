/**
 * S8 Writer (`Writer.dc.html`).
 */

import { z } from "zod";

import { LIBRARY_LIMITS } from "../cmo/library";
import { SALES_PLATFORMS } from "../cmo/social/conversations";

import { PlatformSchema, iso } from "./common";

export const WRITER_KINDS = ["post", "caption"] as const;
export const WRITER_COLUMNS = ["planned", "drafting", "waiting", "scheduled", "posted"] as const;
/** Where a waiting draft's card is: in the queue, held past the day's card budget, or gone (its post still in review). */
export const CARD_STATES = ["waiting", "held", "missing"] as const;

/** A Library conversation a post is written from (wave 3 B3): its summary and where, never its title or author. */
export const DraftSourceSchema = z.object({
  opportunityId: z.string(),
  summary: z.string().max(LIBRARY_LIMITS.summaryChars),
  platform: z.enum(SALES_PLATFORMS),
  community: z.string().max(120),
  /** The thread's address, so the founder can read it again (owner, 2026-11-24); null when it could not be read. */
  url: z.url({ protocol: /^https?$/ }).max(2000).nullable().optional(),
  /** Where it sits in the Sales index ("3.1", Scan #3): the link back to the person (owner, 2026-11-25). */
  ref: z.string().max(12).nullable().optional(),
});

export const DraftSchema = z.object({
  id: z.string(),
  /** Post #n, oldest first (owner, 2026-11-25); posts only. */
  no: z.number().int().positive().optional(),
  kind: z.enum(WRITER_KINDS),
  platform: PlatformSchema,
  /** When it goes out (or went out); null while drafting without a slot. */
  at: iso.nullable(),
  /** Day label when there is no exact time yet ("Fri"). */
  dayText: z.string().max(20).nullable(),
  /** The calendar day it is planned for ("2026-11-12"): what places it in a week; the label alone does not. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  title: z.string().max(300),
  column: z.enum(WRITER_COLUMNS),
  versions: z.number().int().min(1).max(5),
  /** "You edited 2 lines · results tomorrow", "Approved as drafted". */
  note: z.string().max(120).nullable(),
  approvalId: z.string().nullable(),
  /** Set on a waiting draft only: a held or missing card is not in the queue, so the row offers "Show it now". */
  cardState: z.enum(CARD_STATES).nullable().optional(),
  /** When a held card comes in on its own. */
  heldUntil: iso.nullable().optional(),
  /** What "Show it now" sends to `approval_show_now`. */
  ref: z.object({ kind: z.enum(["content_item", "work_order", "editor_project", "short_batch"]), id: z.string() }).nullable().optional(),
  /** The full words of a post, for a waiting row whose card is not in the queue. */
  text: z.string().max(5000).nullable().optional(),
  /** Posts only: the Library conversations it is written from ("Based on 3 conversations"); empty for a founder's brief. */
  sources: z.array(DraftSourceSchema).max(3).optional(),
  /** False when no account is connected for its platform: an approved post never goes out on its own (2026-11-24). */
  connected: z.boolean().optional(),
  /** Platforms of a core post with no connected account while others have one: the founder posts it there by hand. */
  postYourself: z.array(z.string().max(20)).max(4).optional(),
  /** Every channel this one post goes to (`body.targets`). A channel agent's page claims a post whose targets
   *  name it, and says in a line where else the same post goes. Empty for a post with one channel only. */
  targets: z.array(z.string().max(20)).max(5).optional(),
  /** The schedule slot an approved post goes out on: what the row's "Scheduled" button changes the time of. */
  slotId: z.string().nullable().optional(),
});

export const VoiceLineSchema = z.object({ text: z.string().max(200), source: z.string().max(120) });

export const WriterScreenSchema = z.object({
  drafts: z.array(DraftSchema),
  /** The founder's timezone (`profiles.timezone`): every time the list shows and its time picker reads is in it. */
  timezone: z.string().max(64),
  voice: z.object({ lines: z.array(VoiceLineSchema), wordsCut: z.array(z.string().max(40)) }),
});
export type WriterScreen = z.infer<typeof WriterScreenSchema>;
