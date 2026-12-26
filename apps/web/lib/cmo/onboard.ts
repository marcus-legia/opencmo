import "server-only";

/**
 * W0 Onboarding (docs/cmo/san-pham.md §4.3): the website and the lines the founder confirmed (`read-business.ts`) → five
 * documents and the content pillars → the first week, at once.
 *
 * Every write goes through an RPC as the user (web rule #1): `start_cmo_run` blocks overlapping runs and caps them at 5 a
 * day BEFORE any LLM spend; the agent writes each document with `save_marketing_document` and the run id; the run is
 * always finished, even on an error.
 *
 * The first week (cmo-review-2 S2.2): the founder should see the plan and a first draft within minutes, not with the
 * Monday plan. Planning and today's draft are ordinary CMO runs, so they cap and show exactly as any other run; the
 * draft is queued once the plan is written. The first of each is free for an account without a plan (CMO review 3,
 * 3.1: `cmo_first_run_free`, read from history in `cmo_enqueue`); later ones cost 1 credit each.
 */

import { ApiError, apiErrorFromPostgrest } from "@/lib/api/errors";
import { firstRow, rpcOrThrow, type SupabaseClient } from "@/lib/api/handler";
import { requirePaid } from "@/lib/paid-first";
import { parseWallet } from "@/lib/billing/credits";
import { withSpend } from "@/lib/spend/record";
import { createAdminClient } from "@/lib/supabase/admin";

import { sameBusiness, type Business } from "./business";
import { DOCUMENT_KINDS, type OnboardingDrafts } from "./documents";
import { planPillars } from "./field-plan";
import { draftDocuments, firstContentPlan, GenerateError, untouchedContentPlan, withPillars, type PlanFields } from "./generate";
import { kickCmoQueue, kickFirstWeek, startCmoRun, type StartedRun } from "./jobs/start";
import { SETUP_ORDER } from "./onboard-status";
import { readSite, SiteError } from "./site";

type RunRow = { id: string };

/** `firstScan`: the free Reddit scan was queued (free scan plan, A4; the community comes from the strategy). */
export type Onboarded = { runId: string; firstWeek: boolean; firstScan: boolean };

/** What `start_cmo_run` allows: free runs ever, and runs a day. */
const FREE_RUNS = 1;
const RUNS_A_DAY = 5;

/**
 * The rules of `start_cmo_run`, asked before the scan reads a website and pays for a model call: one run at a time, five
 * a day, and a plan (402) once the free runs are used. `start_cmo_run` still decides when the run starts.
 */
export async function requireOnboardRun(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data, error } = await supabase.from("cmo_runs").select("status, created_at").eq("kind", "onboard").order("created_at", { ascending: false }).limit(50);
  if (error) throw apiErrorFromPostgrest(error);
  const runs = ((data ?? []) as { status: string; created_at: string }[]).map((run) => ({ status: run.status, age: Date.now() - Date.parse(run.created_at) }));
  if (runs.some((run) => run.status === "running" && run.age < 10 * 60_000)) throw new ApiError(409, "Your marketing plan is already being built. Give it a minute.");
  if (runs.filter((run) => run.status !== "failed").length >= FREE_RUNS) await requirePaid(supabase, userId);
  if (runs.filter((run) => run.age < 24 * 3_600_000).length >= RUNS_A_DAY) throw new ApiError(409, "You can rebuild your plan 5 times a day. Try again tomorrow, or edit the documents directly.");
}

/** The answer, or `fallback` when it takes longer than `ms`. */
export function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((done) => (timer = setTimeout(() => done(fallback), Math.max(0, ms))));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The paid calls of `work` go on this founder's spend ledger, and stop at their daily cap, as a queued job's do. */
export const onLedger = <T>(admin: SupabaseClient, userId: string, runId: string, work: () => Promise<T>): Promise<T> =>
  withSpend({ via: "service", client: admin, userId, refKind: "cmo_run", refId: runId }, work);

/** Planning may run this long after the route began; then the founder keeps the pillars they have, and the run ends well before the platform's limit. */
const PLAN_MS = 200_000;

/** `started`: when the route began, so the first week's deadline counts everything before the model work. */
export async function runOnboarding(supabase: SupabaseClient, userId: string, site: string, business: Business, started = Date.now()): Promise<Onboarded> {
  const run = firstRow(await rpcOrThrow<RunRow | RunRow[]>(supabase, "start_cmo_run", { p_kind: "onboard", p_input: { site, business } }));
  if (!run) throw new ApiError(500, "Could not start building your plan.");

  const steps = progress(supabase, run.id);
  try {
    await steps.set("site", "running");
    const snapshot = await readSite(site);
    await steps.set("site", "done");
    await steps.set(DOCUMENT_KINDS[0], "running");
    const [brand, postPlan, product, lastSite] = await Promise.all([currentDocument(supabase, userId, "brand"), currentDocument(supabase, userId, "post_plan"), currentDocument(supabase, userId, "product"), siteBefore(supabase, userId)]);
    // The documents come from the website and the plan from the founder's field, at the same time: neither reads the
    // other, and both rest on the confirmed lines.
    await steps.set("research", "running");
    let open = true;
    const planning = onLedger(createAdminClient(), userId, run.id, () =>
      planPillars(business, async () => {
        // Past the time limit the run has moved on: a late report must not start a step again.
        if (!open) return;
        await steps.set("research", "done");
        if (open) await steps.set("pillars", "running");
      }),
    ).catch((error) => (console.error("[cmo] pillars not planned", error), []));
    const drafts = keepFounderBrand(await draftDocuments(snapshot, business), brand);
    // Saved with the pillars they have, so a run that dies while planning takes none away.
    const held = keepPillars(drafts, postPlan, sameBusiness({ site: lastSite, field: product?.category }, { site, business }));
    for (const [index, kind] of DOCUMENT_KINDS.entries()) {
      const body = kind === "post_plan" ? keepFounderContentPlan(held, postPlan).post_plan : drafts[kind];
      await rpcOrThrow(supabase, "save_marketing_document", { p_kind: kind, p_body: body, p_run: run.id });
      await steps.set(kind, "done");
      const next = DOCUMENT_KINDS[index + 1];
      if (next) await steps.set(next, "running");
    }
    const pillars = await within(planning, started + PLAN_MS - Date.now(), []);
    open = false;
    if (pillars.length) await rpcOrThrow(supabase, "save_marketing_document", { p_kind: "post_plan", p_body: keepFounderContentPlan(withPillars(drafts, pillars), postPlan).post_plan, p_run: run.id });
    // The save above put the lines on their shelves; this adds the words and the link behind each. Without them the
    // ideas still work, so a failure here does not fail the run.
    const found = pillars.flatMap((p) => p.ingredients ?? []);
    if (found.length) await createAdminClient().rpc("cmo_add_ingredients", { p_user: userId, p_run: run.id, p_rows: found }).then(({ error }) => {
      if (error) console.warn("[cmo] ingredient sources not saved", error.message);
    });
    await steps.set("research", "done");
    await steps.set("pillars", "done");
    // The confirmed customers are the founder's answer to who they sell to; it is given only now, because it also writes
    // the Strategy, which a run that fails must leave as it was.
    await supabase.rpc("cmo_onboarding_answers", { p_answers: { sells_to: business.customers } }).then(({ error }) => {
      if (error) console.warn("[cmo] onboarding answers not applied", error.message);
    });
    await rpcOrThrow(supabase, "finish_cmo_run", { p_id: run.id, p_ok: true });
  } catch (error) {
    await steps.fail();
    const known = error instanceof SiteError || error instanceof GenerateError;
    const message = known ? error.message : "We could not build your plan. Try again in a minute.";
    if (!known && !(error instanceof ApiError)) console.error("[cmo] onboarding failed", error);
    await supabase.rpc("finish_cmo_run", { p_id: run.id, p_ok: false, p_error: message });
    if (error instanceof ApiError) throw error;
    throw new ApiError(known && error instanceof SiteError ? 422 : 502, message);
  }
  // The free run comes first (free scan plan, A4; since 2026-12-18 it reads a community rather than hunting for
  // people): queued and kicked before the week's plan.
  const firstScan = await startFirstScan(supabase, started);
  await startEmailZones(supabase);
  // Only a founder whose first week never got going gets one at once; reading the website again otherwise rewrites the
  // documents only. A failed first plan or draft does not count, so reading the site again retries it (free once for an
  // account without a plan: `cmo_first_run_free`).
  const live = (kind: "plan_week" | "post_draft") =>
    supabase.from("cmo_runs").select("status, input").eq("kind", kind).neq("status", "failed").limit(20);
  const [{ data: plans }, { data: drafts }] = await Promise.all([live("plan_week"), live("post_draft")]);
  // A run sent to the founder's Claude inbox (removed 2026-11-14) ended "done" without writing anything: it does not
  // count, so a founder left with one gets their first week now.
  type Row = { status: string; input: { brain?: unknown } | null };
  const real = (rows: unknown) => ((rows ?? []) as Row[]).filter((row) => row.input?.brain !== "claude");
  const planRows = real(plans);
  if (planRows.length === 0) return { runId: run.id, firstWeek: await startFirstWeek(supabase, userId, started), firstScan };
  // The plan is done and its draft failed: draft again. Not while the plan still runs (its own trigger drafts).
  const planDone = planRows.some((row) => row.status === "done");
  if (planDone && real(drafts).length === 0) return { runId: run.id, firstWeek: await startFirstDraft(supabase), firstScan };
  return { runId: run.id, firstWeek: false, firstScan };
}

/** The Brand the founder already has, when the website is read again; null on the first read. */
async function currentDocument(supabase: SupabaseClient, userId: string, kind: "brand" | "post_plan" | "product"): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.from("marketing_documents_latest").select("body").eq("user_id", userId).eq("kind", kind).maybeSingle<{ body: Record<string, unknown> }>();
  return error ? null : (data?.body ?? null);
}

/** The website the current documents were written from; null on the first read. */
async function siteBefore(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await supabase.from("cmo_runs").select("input").eq("user_id", userId).eq("kind", "onboard").eq("status", "done").order("created_at", { ascending: false }).limit(1).maybeSingle<{ input: { site?: unknown } | null }>();
  return typeof data?.input?.site === "string" ? data.input.site : null;
}

/**
 * Reading the website again rewrites the Post plan, but a content plan the founder (or the chat, at their ask) changed
 * is theirs: it is kept. One still as the onboarding wrote it is written again from the new topics.
 */
export function keepFounderContentPlan(drafts: OnboardingDrafts, current: Record<string, unknown> | null): OnboardingDrafts {
  const plan = typeof current?.content_plan === "string" ? current.content_plan.trim() : "";
  if (!plan) return drafts;
  const topics = Array.isArray(current?.topics) ? current.topics.filter((t): t is string => typeof t === "string") : [];
  const rhythm = typeof current?.rhythm === "string" ? current.rhythm : "";
  // The pillars too since 2026-12-09: the first plan is written from them, so a rebuild without them would not match
  // the saved text and every founder's plan would look edited.
  const pillars = Array.isArray(current?.pillars) ? (current.pillars as PlanFields["pillars"]) : undefined;
  if (untouchedContentPlan(plan, { topics, rhythm, pillars })) return drafts;
  return { ...drafts, post_plan: { ...drafts.post_plan, content_plan: plan } };
}

/** A scan that found nothing to plan from leaves the pillars the founder has, as long as they are about the same business. */
export function keepPillars(drafts: OnboardingDrafts, current: Record<string, unknown> | null, same: boolean): OnboardingDrafts {
  const pillars = Array.isArray(current?.pillars) ? (current.pillars as OnboardingDrafts["post_plan"]["pillars"]) : [];
  if (!same || !pillars?.length) return drafts;
  const post_plan = { ...drafts.post_plan, pillars, topics: pillars.map((p) => p.name) };
  return { ...drafts, post_plan: { ...post_plan, content_plan: firstContentPlan(post_plan) } };
}

/**
 * Reading the website again rewrites the documents, but what the founder put in the Brand themselves (writing samples,
 * screenshots, their intro line) is not the website's to replace.
 */
export function keepFounderBrand(drafts: OnboardingDrafts, current: Record<string, unknown> | null): OnboardingDrafts {
  if (!current) return drafts;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : []);
  const look = current.look && typeof current.look === "object" ? (current.look as Record<string, unknown>) : {};
  const samples = list(current.voice_samples);
  const shots = list(look.screenshots);
  const intro = typeof current.intro_line === "string" ? current.intro_line.trim() : "";
  return {
    ...drafts,
    brand: {
      ...drafts.brand,
      ...(samples.length ? { voice_samples: samples } : {}),
      ...(intro ? { intro_line: intro } : {}),
      look: { ...drafts.brand.look, ...(shots.length ? { screenshots: shots } : {}) },
    },
  };
}

/** The plan is there but its first draft failed: queue the draft again (the plan's own trigger only queues it once). */
async function startFirstDraft(supabase: SupabaseClient): Promise<boolean> {
  try {
    await startCmoRun(supabase, "post_draft", { source: "onboarding" });
    return true;
  } catch (error) {
    console.error("[cmo] could not queue the first draft again", error);
    return false;
  }
}

/** The step ids Setup words (`lib/cmo/onboard-status.ts`): the website, each document as it is saved, then the field and the pillars. */
export type OnboardStepId = "site" | (typeof DOCUMENT_KINDS)[number] | "research" | "pillars";
type StepState = "running" | "done" | "failed";

/**
 * The run's real steps (CMO review 3, 3.2), written as the founder (`cmo_onboard_step`). Best effort: a step that
 * cannot be written never stops onboarding, Setup only shows less.
 */
function progress(supabase: SupabaseClient, runId: string) {
  const list: { id: OnboardStepId; status: StepState }[] = [];
  // The documents and the plan report at the same time: written one after the other, so an older list never lands last.
  let last: Promise<void> = Promise.resolve();
  const write = () => (last = last.then(send));
  const send = async () => {
    list.sort((a, b) => SETUP_ORDER.indexOf(a.id) - SETUP_ORDER.indexOf(b.id));
    const { error } = await supabase.rpc("cmo_onboard_step", { p_run: runId, p_steps: list });
    if (error) console.warn("[cmo] onboarding step not written", error.message);
  };
  return {
    async set(id: OnboardStepId, status: StepState) {
      const found = list.find((step) => step.id === id);
      if (found) found.status = status;
      else list.push({ id, status });
      await write();
    },
    async fail() {
      const running = list.find((step) => step.status === "running");
      if (!running) return;
      running.status = "failed";
      await write();
    },
  };
}

/** The onboarding route's time limit (`maxDuration` 300 s), less a margin, from the route's start: `after()` work must end before the platform kills it. */
const ROUTE_MS = 280_000;

/**
 * The Email agent works out who buys from this founder as soon as the website is read (owner, 2026-12-25), once: it
 * used to wait until they opened its page, and most never did. The job then starts the first search (or, without a
 * top-up, the three people demo mode shows). Free, through the queue, and never a reason for onboarding to fail.
 */
async function startEmailZones(supabase: SupabaseClient): Promise<void> {
  try {
    const { data, error } = await supabase.from("cmo_runs").select("id").eq("kind", "outreach_zones").neq("status", "failed").limit(1);
    if (error) throw new Error(error.message);
    if ((data ?? []).length > 0) return;
    await startCmoRun(supabase, "outreach_zones", { source: "onboarding" }, { kick: false });
  } catch (error) {
    console.error("[cmo] could not queue the first email search", error);
  }
}

/** What the scan may take in `after()`: started later than this before the route's deadline, it waits for the sweep. */
const SCAN_MS = 150_000;

/**
 * Queues the founder's first Sales scan, once: none that is queued, running or done yet (a failed one is tried again,
 * as `cmo_first_run_free` gives the free scan back). It goes through the queue, never inline: the documents are saved
 * and the route answers at once. False when it was not queued: the reader is not set up on this server (503),
 * paused, capped, no plan after the free one, or the strategy names no community to read. Onboarding goes on either
 * way.
 */
async function startFirstScan(supabase: SupabaseClient, started: number): Promise<boolean> {
  const { data, error } = await supabase.from("cmo_runs").select("id").eq("kind", "reddit_scan").neq("status", "failed").limit(1);
  if (error) {
    console.error("[cmo] could not read the Reddit runs", error.message);
    return false;
  }
  if ((data ?? []).length > 0) return false;
  // Only the free scan starts on its own. A paid founder's scan costs credits, and every paid scan is one they ask for
  // (review of #238: reading the site again queued a paid scan nobody approved).
  const { data: wallet, error: walletError } = await supabase.rpc("my_credits");
  if (walletError) {
    console.error("[cmo] could not read the credits before the first scan", walletError.message);
    return false;
  }
  if (parseWallet(wallet)?.open !== false) return false;
  // Which community: the first place the strategy says this founder's people ask. Without one there is nothing to
  // read, and a scan of a community nobody named would spend the free run on a guess.
  const { data: strategy } = await supabase
    .from("marketing_documents")
    .select("body")
    .eq("kind", "strategy")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle<{ body: { where_they_ask?: unknown } }>();
  const places = Array.isArray(strategy?.body?.where_they_ask) ? (strategy.body.where_they_ask as unknown[]) : [];
  const sub = places
    .map((place) => (typeof place === "string" ? place.trim().replace(/^\/?r\//i, "").toLowerCase() : ""))
    .find((name) => /^[a-z0-9_]{2,21}$/.test(name));
  if (!sub) return false;
  let scan: StartedRun;
  try {
    scan = await startCmoRun(supabase, "reddit_scan", { source: "onboarding", subs: [sub], window: "three_days" }, { kick: false });
  } catch (error) {
    console.error("[cmo] could not queue the first Reddit scan", error);
    return false;
  }
  const left = started + ROUTE_MS - Date.now();
  if (scan.status === "queued" && left > SCAN_MS) kickCmoQueue(scan.id, left - 5_000);
  // One Reddit post for the community just read, part of the same free scan (owner, 2026-12-22). It reads the rules
  // itself when the scan has not saved them yet.
  await startCmoRun(supabase, "reddit_draft", { source: "onboarding", sub }, { kick: false }).catch((error: unknown) => console.error("[cmo] could not queue the first Reddit post", error));
  return true;
}

/**
 * Queues the week's plan and runs it, then today's draft (`kickFirstWeek`). False when the plan could not be queued
 * (paused, capped, no credits, no plan after the free one): the documents are saved either way.
 */
async function startFirstWeek(supabase: SupabaseClient, userId: string, started: number): Promise<boolean> {
  // The first week plans posts even before the free scan fills the Library (`planWeek`, onboarding exception).
  const input: Record<string, unknown> = { source: "onboarding" };
  let plan: StartedRun;
  try {
    plan = await startCmoRun(supabase, "plan_week", input, { kick: false });
  } catch (error) {
    console.error("[cmo] could not queue the first week's plan", error);
    return false;
  }
  if (plan.status === "queued") kickFirstWeek(userId, plan.id, started + ROUTE_MS);
  return true;
}
