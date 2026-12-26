import { NextResponse, type NextRequest } from "next/server";
import { CRON_MONITORS, withCronMonitor } from "@/lib/ops/cron-monitor";

import { cronAuthorized } from "@/lib/cron-auth";
import { classifyEdits, supabaseOutcomeStore } from "@/lib/cmo/jobs/classify-edits";
import { llmReady } from "@/lib/cmo/jobs/llm";
import { runProgressCheck } from "@/lib/cmo/jobs/progress-run";
import { cmoPausedEverywhere } from "@/lib/cmo/pause";
import { emailSender } from "@/lib/notify/email";
import { vapidFromEnv } from "@/lib/notify/push";
import { runAutoTopUps } from "@/lib/billing/auto-topup";
import { sendCreditEmails } from "@/lib/notify/credits";
import { sendReplyAlerts } from "@/lib/notify/reply-alert";
import { checkDueDomains } from "@/lib/outreach/domain";
import { outreachHourly } from "@/lib/outreach/inbox";
import { mailAdapter } from "@/lib/outreach/mail";
import { enqueueDueLoops } from "@/lib/cmo/schedule";
import { SITE_URL } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { watchLive } from "@/lib/watch/flag";
import { createReader } from "@/lib/watch/read";
import { runWatch } from "@/lib/watch/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The CMO's schedule. Modal's `cmo_schedule` cron calls this every hour, at :05.
 *
 * Each call enqueues the loops of the founders whose morning has come (`schedule.ts` `loopHour`) and who have no run
 * of that loop today, so an hour that failed is made up by the next. Running them is not done here: Modal's `sweep()`
 * sees the queued runs within a minute and calls `/api/internal/cmo/run` once per run, so every run gets its own
 * function instead of one 300 s function walking every user.
 *
 * Before that it drops the planned posts and scans more than two days late (`cmo_expire_planned`), so a missed day
 * does not push every later post back. Once a day, in the first hour (UTC), it also runs the progress check over
 * every week's order tree (`progress-run.ts`: code only, at most one replan per founder) and labels yesterday's
 * edited approvals (`classify-edits.ts`), capped so it stays a small part of this call. A failure in any of the
 * three never fails the schedule. Every hour it also does cold outreach's after-send work (`lib/outreach/inbox.ts`).
 */
async function run(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"), "cmo")) {
    return NextResponse.json({ error: "Forbidden." }, { status: 401 });
  }
  if (cmoPausedEverywhere()) return NextResponse.json({ paused: true });
  const admin = createAdminClient(AbortSignal.timeout((maxDuration - 10) * 1000));
  const expired = await admin.rpc("cmo_expire_planned").then(({ data, error }) => {
    if (error) console.error("[cron] cmo expire planned", error.message);
    return error ? null : (data as number);
  });
  // A post card left waiting past its time gets the next free one before the founder opens it (28/11 review).
  const refreshed = await admin.rpc("post_refresh_proposals").then(({ data, error }) => {
    if (error) console.error("[cron] cmo refresh post times", error.message);
    return error ? null : (data as number);
  });
  // A failure here is answered at the end: the founder still hears about a reply and about their credits.
  const loops = await enqueueDueLoops(admin).catch((error) => {
    console.error("[cron] cmo", error);
    return null;
  });
  // Cold outreach spec 06: replies still to read, unsubscribe mail, silent threads closed. Never fails the schedule.
  const mail = outreachMail();
  await outreachHourly(admin, mail);
  // SPF, DKIM and DMARC of the mailboxes connected here, once a week or the day after something was wrong.
  if (mail && mail.name !== "fake") await checkDueDomains(admin);
  // Replies read just now, or whose email failed earlier: the founder is told once each.
  await sendReplyAlerts(admin, emailSender(), vapidFromEnv(), { appUrl: SITE_URL });
  // Charge before writing: an account topped up now is not also told that it is low.
  await runAutoTopUps(admin);
  await sendCreditEmails(admin, emailSender(), { appUrl: SITE_URL });
  // Competitors' public pages, a few each hour. Last of the hourly work, with its own time limit, and never fails it.
  if (watchLive()) await runWatch(admin, createReader(), { budgetMs: 45_000, limit: 120 }).catch((error) => console.error("[cron] cmo watch", error));
  if (!loops) return NextResponse.json({ error: "Could not read users." }, { status: 500 });
  if (new Date().getUTCHours() !== 0) return NextResponse.json({ ...loops, expired, refreshed });
  const progress = await runProgressCheck(admin).catch((error) => {
    console.error("[cron] cmo progress check", error);
    return null;
  });
  const edits = llmReady("checker")
    ? await classifyEdits(supabaseOutcomeStore(admin), { limit: 30 }).catch((error) => {
        console.error("[cron] cmo classify_edits", error);
        return null;
      })
    : null;
  return NextResponse.json({ ...loops, expired, refreshed, progress, edits });
}

function outreachMail() {
  try {
    return mailAdapter();
  } catch {
    return null;
  }
}

/** Checks in with Sentry's cron monitor once the caller is the clock (`lib/ops/cron-monitor.ts`). */
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"), "cmo")) {
    return NextResponse.json({ error: "Forbidden." }, { status: 401 });
  }
  return withCronMonitor(CRON_MONITORS.cmo, () => run(request));
}
