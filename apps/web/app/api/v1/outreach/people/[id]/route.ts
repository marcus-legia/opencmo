import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { kickCmoQueue } from "@/lib/cmo/jobs/start";
import { PAUSED_EVERYWHERE, cmoPausedEverywhere } from "@/lib/cmo/pause";
import { loadRadar } from "@/lib/outreach/load";
import { CURRENCIES, WORTH_MAX_CENTS } from "@/lib/outreach/numbers";
import { sendFirstEmail, sendInThread } from "@/lib/outreach/sending";
import { NOT_FIT_REASONS } from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

/**
 * One person on the Drafts tab (cold outreach spec 03): skip, not a fit (with an optional reason), back to the list,
 * write to another address the radar saw, edit the first email or have it written again (spec 04). The database
 * functions hold the rules. After the first email (spec 06): a follow-up, an answer to their reply, or Done.
 */
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("skip") }),
  z.object({
    action: z.literal("not_fit"),
    reason: z.enum(NOT_FIT_REASONS).nullable().default(null),
  }),
  z.object({ action: z.literal("back") }),
  z.object({
    action: z.literal("use_email"),
    email: z.string().trim().min(3).max(254),
  }),
  // Spec 04: the founder's own words, or the email written again.
  z.object({
    action: z.literal("edit"),
    subject: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(5000),
  }),
  z.object({ action: z.literal("redo") }),
  // Spec 05: send exactly what the founder sees, saved or not.
  z.object({
    action: z.literal("send"),
    subject: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(5000),
  }),
  // Spec 06: in the first email's thread; Done (or Stop following up) closes it.
  z.object({
    action: z.literal("follow_up"),
    body: z.string().trim().min(1).max(5000),
  }),
  // The reply the founder read: a newer one arriving meanwhile is read first.
  z.object({
    action: z.literal("answer"),
    body: z.string().trim().min(1).max(5000),
    replyId: z.string().uuid(),
  }),
  z.object({ action: z.literal("close") }),
  // Not now, with the day they come back; Won; and undo for either, or for Done.
  z.object({
    action: z.literal("later"),
    on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a day."),
  }),
  // What the customer is worth is the founder's to say, or to leave out.
  z.object({
    action: z.literal("won"),
    worth: z
      .object({
        cents: z.number().int().min(1).max(WORTH_MAX_CENTS),
        currency: z.enum(CURRENCIES),
      })
      .nullable()
      .default(null),
  }),
  // The answer to their latest reply, written again (or for the first time).
  z.object({ action: z.literal("draft_answer") }),
  z.object({ action: z.literal("reopen") }),
  // Gmail never confirmed an email: the founder looked in their Sent folder.
  z.object({ action: z.literal("settle"), wentOut: z.boolean() }),
]);
const Id = z.string().uuid();

export const PATCH = withApi(
  {
    body: Body,
    rateLimit: { bucket: "composer", limit: 120, windowSeconds: 3600 },
  },
  async ({ supabase, user, params: raw, body }) => {
    const id = Id.safeParse(raw.id);
    if (!id.success)
      throw new ApiError(404, "That person is no longer on your list.");
    const params = { id: id.data };
    if (body.action === "send") {
      await sendFirstEmail(
        supabase,
        user.id,
        params.id,
        body.subject,
        body.body,
      );
    } else if (body.action === "follow_up") {
      await sendInThread(supabase, user.id, params.id, "follow_up", body.body);
    } else if (body.action === "answer") {
      await sendInThread(
        supabase,
        user.id,
        params.id,
        "answer",
        body.body,
        body.replyId,
      );
    } else if (body.action === "close") {
      await rpcOrThrow(supabase, "outreach_person_close", {
        p_person: params.id,
      });
    } else if (body.action === "later") {
      await rpcOrThrow(supabase, "outreach_person_later", {
        p_person: params.id,
        p_on: body.on,
      });
    } else if (body.action === "won") {
      await rpcOrThrow(supabase, "outreach_person_won", {
        p_person: params.id,
        p_cents: body.worth?.cents ?? null,
        p_currency: body.worth?.currency ?? null,
      });
    } else if (body.action === "draft_answer") {
      if (cmoPausedEverywhere()) throw new ApiError(503, PAUSED_EVERYWHERE);
      await rpcOrThrow(supabase, "outreach_reply_draft_redo", {
        p_person: params.id,
      });
      kickCmoQueue();
    } else if (body.action === "reopen") {
      await rpcOrThrow(supabase, "outreach_person_reopen", {
        p_person: params.id,
      });
    } else if (body.action === "settle") {
      await rpcOrThrow(supabase, "outreach_send_settle", {
        p_person: params.id,
        p_went_out: body.wentOut,
      });
    } else if (body.action === "edit") {
      await rpcOrThrow(supabase, "outreach_draft_edit", {
        p_person: params.id,
        p_subject: body.subject,
        p_body: body.body,
      });
    } else if (body.action === "redo") {
      if (cmoPausedEverywhere()) throw new ApiError(503, PAUSED_EVERYWHERE);
      await rpcOrThrow(supabase, "outreach_draft_redo", {
        p_person: params.id,
      });
      kickCmoQueue();
    } else if (body.action === "use_email") {
      await rpcOrThrow(supabase, "outreach_person_use_email", {
        p_person: params.id,
        p_email: body.email,
      });
    } else {
      await rpcOrThrow(supabase, "outreach_person_decide", {
        p_person: params.id,
        p_choice: body.action,
        p_reason: body.action === "not_fit" ? body.reason : null,
      });
    }
    return loadRadar(supabase, user.id);
  },
);
