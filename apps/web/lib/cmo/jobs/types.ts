/**
 * Shared types of the CMO work queue. A plain file (not server-only), so `jobs.check.ts` can build an in-memory
 * store.
 */

import type { PostingPlan } from "../posting-plan";
import type { AgentFlags } from "../agent-flags";
import type { DocumentKind } from "../documents";
import type { VideoSource } from "../writer/types";
import type { ReviewPost, WeeklyReview } from "../weekly-review";
import type { Ingredient, NewIngredient } from "../ingredients";
import type { SlotPlan } from "../week-schedule";
import type { AccountMetricRow } from "./metrics-source";
import type { SalesPlatform } from "../social/conversations";
import type { LibrarySaveItem, LibraryTopTheme } from "../library";
import type { ReachSaveItem } from "../reach";

export type CmoJobKind =
  | "plan_week"
  | "post_draft"
  | "competitor_research"
  | "pull_metrics"
  | "summarize_memory"
  | "review_week"
  /** New ideas for the pillars' shelves, Sunday after the review (2026-12-23). Free; only the schedule queues it. */
  | "refresh_ingredients"
  | "write_caption"
  | "publish_post"
  /** cmo-review-3 2.2: the founder's draft ratings → up to five rules, free (`cmo_rate_drafts` queues it). */
  | "distill_ratings"
  /** Daily core drafts D4: the founder's "Rewrite for <platform>" on a post card (`repurpose_post` in SQL queues it). */
  | "repurpose_post"
  | "compose_check"
  /** The Reddit agent (2026-12-17): one post for one community, written against that community's rules. */
  | "reddit_draft"
  | "reddit_scan"
  /** Cold outreach spec 01 §2: the founder's website read once into the radar's zones (free; the radar has no model). */
  | "outreach_zones"
  | "outreach_draft"
  /** Someone wrote back: the answer, drafted for the founder (2026-12-26). */
  | "outreach_reply";
/** Someone who stayed silent and whose next follow-up is due; `sent` is what they got so far, oldest first. */
export type OutreachFollowUpTarget = {
  id: string;
  name: string;
  site: string;
  personName: string | null;
  zone: string | null;
  step: 1 | 2;
  subject: string;
  sent: { body: string }[];
};
/** One person the radar found who waits for a first email (cold outreach spec 04). */
export type OutreachDraftTarget = { id: string; name: string; site: string; signal: string; personName: string | null; email: string; zone: string | null };

/** One reply to answer: the whole exchange, oldest first, ending with it. */
export type OutreachReplyTarget = {
  name: string;
  site: string;
  personName: string | null;
  about: string | null;
  turns: { who: "founder" | "them"; text: string }[];
};

/** What the person's card says, from their own website (2026-12-25). `fit` null: not sure, or the site was not read. */
export type OutreachLook = { about: string | null; why: string | null; fit: "yes" | "no" | null; fitReason: string | null };

/** One kind of customer the outreach radar searches for (cold outreach spec 01 §2, `outreach_zones`). */
/** Cold outreach spec 08: a kind of customer and the ways the radar searches for it (`source` is one of `ZONE_SOURCES`). */
export type OutreachZone = { who: string; why: string; plans: { source: string; query: string }[]; location: string | null };
/** A place as the model names it; `geo_resolve` turns it into an id. */
export type OutreachPlaceName = { country: string; region: string; city: string };

export const CMO_JOB_KINDS: CmoJobKind[] = ["plan_week", "post_draft", "competitor_research", "pull_metrics", "summarize_memory", "review_week", "refresh_ingredients", "write_caption", "publish_post", "distill_ratings", "repurpose_post", "compose_check", "reddit_draft", "reddit_scan", "outreach_zones", "outreach_draft", "outreach_reply"];

/** What a weekly goal counts. Only things the product can measure itself. */
export type GoalMetric = "posts" | "replies" | "views";
export type Goal = { id: string; week: string; goal: string; metric: GoalMetric; target: number; status: "proposed" | "approved" | "rejected"; result: number | null };
/** What a week reached: posts approved, replies the founder marked (any platform), views on posts. */
export type WeekResults = Record<GoalMetric, number>;

/** What a memory or a lesson is about; a job reads its own topic plus `general`. */
export type MemoryTopic = "general" | "post" | "sales" | "video" | "research";
export const MEMORY_TOPICS: MemoryTopic[] = ["general", "post", "sales", "video", "research"];

/** Tier 2: one event (a preference the founder typed, a skip reason, a result). */
export type MemoryEvent = { kind: "preference" | "fact" | "feedback" | "result"; topic: MemoryTopic; body: string; created_at: string };

/** Tier 3: a weekly lesson for one topic; `week` is the Monday it covers. */
/** A voice note as `voice_notes_for` returns it: the founder's own words from one decision, and its platform. */
/** `source`: what the note was learned from (`voice_notes_of`): an edit, a skip, or a draft approved as written. */
export type VoiceNoteRow = { body: string; platform: string | null; created_at: string; weight: number; source?: "edited" | "skipped" | "approved" | string };

/** One rated version of a draft (cmo-review-3 2.2), with the words as they were rated. */
export type DraftRating = {
  id: string;
  item_id: string;
  version: number;
  verdict: "up" | "down";
  reason_code: string | null;
  note: string | null;
  words: string;
};

export type Lesson = { week: string; topic: MemoryTopic; body: string };

/** What W7 learned from competitors: every pattern carries the URL of a post as evidence. */
export type CompetitorInsight = {
  accounts: { handle: string; posts: number; baseline: number; confidence: "low" | "ok" }[];
  hooks: { pattern: string; example: string; url: string; lift: number; why: string }[];
  formats: string[];
  ideas: { idea: string; inspired_by: string }[];
  measured_at: string;
};

/**
 * What works on short video in the founder's niche (P5 R2): standout shorts on TikTok and YouTube for the strategy's
 * topics. Only text, numbers and the URL are kept, never the video; a video without a URL from the read is dropped.
 */
export type NicheVideoInsight = {
  topics: string[];
  videos: {
    platform: "tiktok" | "youtube";
    url: string;
    author: string;
    views: number;
    /** Views over the median of the same search. */
    lift: number;
    /** The opening line as said or captioned, cut to 200 characters. */
    hook: string;
    format: string;
    why: string;
  }[];
  formats: string[];
  measured_at: string;
};

/**
 * One measurement of a published post. `source` says who read it (P6): `public` is the public reading through the
 * social reader, `zernio` the numbers of a post that went out through Zernio. Missing optional fields are unreported.
 */
export type MetricRow = {
  item_id: string;
  url: string;
  /** Null: not reported (stored as null, never zero). The public reading always has all four. */
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  source?: "public" | "zernio";
  /** The channel the numbers are from: a shared post has one reading per channel. */
  platform?: string;
  impressions?: number | null;
  engagements?: number | null;
};

/** A post a slot published through Zernio, with the calendar item its numbers belong to. */
export type ZernioPostRow = {
  item_id: string | null;
  external_id: string;
  external_url: string | null;
  platform: string;
  social_account_id: string | null;
  zernio_account_id: string | null;
  published_at: string;
};

/** A replied thread due its outcome check (SQL `cmo_reply_outcomes_due`). `reply` is what the founder posted. */
export type ReplyOutcomeDue = {
  outcome_id: string;
  opportunity_id: string;
  platform: SalesPlatform;
  url: string;
  community: string;
  reply: string;
  outcome_url: string | null;
};

/** A person due a nudge (wave 3 B2): the thread and the founder's reply, nothing about the author. */
export type NudgeDue = { opportunity_id: string; url: string; platform: SalesPlatform; community: string; title: string; snippet: string; reply: string | null; posted_at: string | null };

export type ConnectedAccountRow = { id: string; platform: AccountMetricRow["platform"]; handle: string; zernio_account_id: string };

export type StepStatus = "running" | "done" | "failed" | "skipped";
export type Step = { tool: string; label: string; status: StepStatus };

export type QueuedRun = {
  id: string;
  user_id: string;
  kind: CmoJobKind;
  input: Record<string, unknown>;
  attempt: number;
  /** What the run holds (`cmo_runs.credits`); 0 for a free run. Unset in older stores: not free. */
  credits?: number;
};

export type ItemStatus = "planned" | "drafting" | "in_review" | "approved" | "published" | "skipped" | "failed";

export type ItemRow = {
  id: string;
  run_id: string | null;
  department: "post" | "sales" | "video";
  platform: string;
  day: string;
  idea: string;
  reason: string;
  status: ItemStatus;
  priority: "high" | "medium" | "low";
  body: Record<string, unknown>;
  final_text: string | null;
  external_url: string | null;
  decided_at: string | null;
  published_at: string | null;
  created_at: string;
};

/** `image`: a post that gets an image from the Post image squad once the founder approves it (C3). */
/**
 * `targets`: posts only, the platform ids one core post goes to (the posting plan's slot); `platform` is the first one's
 * label. `slot`: that slot's index within its day, so saving a new plan retargets each post by it (`save_posting_plan`).
 */
/** `sources`: posts only, the Library conversations it is written from (B3); `cmo_plan_week` keeps the valid ones. */
/**
 * `planned_from: "day_fill"`: made by the morning fill
 * for a slot the week plan did not cover; its idea is written by the draft. `plan`: what the week's schedule gave the
 * post to be written from (`week-schedule.ts`).
 */
export type PlanItem = { department: "post" | "sales" | "video"; platform: string; day: string; idea: string; reason: string; image?: boolean; targets?: string[]; slot?: number; sources?: PostSource[]; planned_from?: "brief" | "onboarding" | "day_fill"; angle?: PostAngle; plan?: SlotPlan; /** The idea is a line of the founder's content plan. */ source?: "content_plan" };

/** The X News story a draft of before 2026-12-22 rode, on its body as `news`: its card still shows it. No new draft has one. */
export type PostNews = {
  /** The story's headline; at most 120 characters. */
  name: string;
  /** At most 400 characters, from the story. */
  summary: string;
  /** `https://x.com/i/status/<first cluster post id>`; "" when the story has no post. */
  url: string;
  /** `x_news_stories.id`. */
  rowId: string;
  /** `x_news_stories.topic_key`: the same news told by several stories shares it. */
  topicKey: string;
  /** X's story id (Part B6): the same story keeps it across snapshots, whatever key each one gave it. */
  storyId?: string;
  /** When the draft rode it (ISO, Part B6): "taken in the last three days" counts from here, not the planned day. */
  at?: string;
  /** At most 200 characters: the picker's reason, shown to the founder. */
  why: string;
};

/**
 * What a post does (owner, 2026-11-24): `share` tells what people asked this week and what helps; `cta` ends with a soft
 * call to try the product. About four in five share. Absent on items planned before it: read as `share`.
 */
export const POST_ANGLES = ["share", "cta"] as const;
export type PostAngle = (typeof POST_ANGLES)[number];

export type Documents = Partial<Record<DocumentKind, Record<string, unknown>>>;

/**
 * A Library conversation a post was written from (wave 3 contract). Stored on content items written from the Library
 * and shown as "Based on N conversations" by its summary, never the thread's title.
 */
export type PostSource = { opportunityId: string; summary: string; platform: SalesPlatform; community: string };

/** One part of an opportunity's score: the number and the quote that earned it (shown in the Sales card's drawer). */
export type ScorePart = { label: "Pain" | "Fit" | "Timing" | "Reach" | "Evidence"; score: number; max: number; evidence: string };

/** A Reddit thread worth joining, ready to become a card (W4). */
export type Opportunity = {
  url: string;
  community: string;
  title: string;
  author: string;
  snippet: string;
  posted_at: string | null;
  comments: number;
  score: number;
  score_parts: ScorePart[];
  /** Empty for a skipped thread: it is kept for the Sales screen, with no draft and no card. */
  reply: string;
  /** Which model and prompt drafted the reply (`edit-taxonomy.ts`). */
  gen?: { model: string; prompt_version: string };
  /** P5 R1: the rule the draft was written under, and why ("r/x forbids self-promotion"). */
  rule?: SubredditVerdict;
  rule_why?: string;
  /** 5.1: what a member needs before posting there, when the rules say it. */
  min_karma?: number;
  min_account_age_days?: number;
  /** P6 R4, Sales finder A1: where the thread is. Omitted means Reddit (the column's default). */
  platform?: SalesPlatform;
};

/** A card the free scan saved without a reply (free scan A5). */
export type UndraftedOpportunity = {
  id: string;
  url: string;
  platform: SalesPlatform;
  community: string;
  title: string;
  author: string;
  snippet: string;
  posted_at: string | null;
  comments: number;
  rule: SubredditVerdict;
  rule_why: string | null;
};

/**
 * What a subreddit's rules allow (P5 R1, widened in 5.1): name the product (`safe`), name it only with the relation
 * stated (`requires_disclosure`), help only (`no_product_mention`), help only because the rules could not be read
 * (`not_verified`), or stay out (`skip`).
 */
export const SUBREDDIT_VERDICTS = ["safe", "requires_disclosure", "no_product_mention", "not_verified", "skip"] as const;
export type SubredditVerdict = (typeof SUBREDDIT_VERDICTS)[number];
/** Values stored before 5.1, still read from old rows and replays. */
export type LegacyVerdict = "mention_ok" | "help_only";

/** An old or new stored value → the 5.1 state; anything else reads as not verified (help only). */
export function toVerdict(value: unknown): SubredditVerdict {
  if (value === "mention_ok") return "safe";
  if (value === "help_only") return "no_product_mention";
  return (SUBREDDIT_VERDICTS as readonly unknown[]).includes(value) ? (value as SubredditVerdict) : "not_verified";
}

/** Whether a draft under this verdict may name the founder's product. */
export const mayMention = (verdict: SubredditVerdict) => verdict === "safe" || verdict === "requires_disclosure";

export type SubredditRule = {
  subreddit: string;
  verdict: SubredditVerdict;
  summary: string;
  read_at: string;
  megathread?: boolean;
  /** Wave 3: the rules forbid DMs or soliciting, so nobody there is DM ready. */
  no_dms?: boolean;
  /**
   * The rules forbid AI-written posts (2026-12-17). Separate from `verdict`, which is about self-promotion: a
   * community can allow a founder to name their product and still remove a generated post. Where this is true,
   * Ferreto hands over the points and the founder writes the post; a draft reworded is still a draft.
   */
  no_ai_posts?: boolean;
  /** The Composer (2026-11-25): the rules as the sub publishes them, its posting guidance, and the avoid/use guide. */
  rules_text?: string | null;
  submit_text?: string | null;
  guide?: { avoid: string[]; use: string[] } | null;
};
/**
 * Free scan (docs/plans/cmo/2026-11-18-free-scan-plan.md): what a Sales scan returns. `queries` and `scanned` let the
 * screen say what was searched when nothing was found, so "none" reads as a product-fit answer, not an error.
 */
export type SalesScanVerdict = "found" | "none";
export type SalesScanOutput = {
  cards: number;
  skipped: number;
  dropped: number;
  refund: boolean;
  platforms: SalesPlatform[];
  failed: SalesPlatform[];
  /** Ran as the account's free scan: no drafts were written. */
  free: boolean;
  /** What it searched, shown when nothing was found. */
  queries: string[];
  /** Threads read after the filters. */
  scanned: number;
  /** "none" when cards === 0. */
  verdict: SalesScanVerdict;
  /**
   * Threads this scan scored and passed over (2026-11-25): the next scans skip them instead of scoring the same weak
   * threads again. Absent on scans before it.
   */
  rejected?: string[];
};

/** The founder's Sales settings (`sales_settings`). */
/** The founder's Sales settings; `platforms` are the places Sales may look (at least one, `sales_settings.platforms`). */
/** Wave 3 A5: when Sales scans on its own (Settings › Sales scans). The store always fills it; missing means `mwf`. */
export const SCAN_CADENCES = ["mwf", "weekdays", "monday"] as const;
export type ScanCadence = (typeof SCAN_CADENCES)[number];
export type SalesSettings = { excluded: string[]; pairs: [string, string][]; platforms: SalesPlatform[]; cadence?: ScanCadence };

/** Every read and write of a CMO job goes through here: Supabase (service role) for real, memory in tests. */
export interface CmoStore {
  /** The service client the spend ledger records with (provider_usage_record); test stores leave it out. */
  spendClient?: import("@/lib/api/handler").SupabaseClient;
  claim(runId?: string): Promise<QueuedRun | null>;
  step(run: QueuedRun, steps: Step[]): Promise<boolean>;
  complete(run: QueuedRun, ok: boolean, output: Record<string, unknown> | null, error: string | null): Promise<boolean>;
  /** The documents, with each pillar's lines taken from the ingredient store (`stocked`). */
  documents(userId: string): Promise<Documents>;
  /**
   * Unexpired notes, most important first; with a topic, that topic plus `general`. `voice: false` leaves out the
   * voice notes (rows learned from a decision), for a writer that reads them on their own through `voiceNotes`.
   */
  memories(userId: string, limit: number, topic?: MemoryTopic, opts?: { voice?: boolean }): Promise<string[]>;
  /** The founder's voice notes (`voice_notes_for`), newest first, with a weight that falls from 1 to 0 with age. */
  voiceNotes(userId: string, limit: number): Promise<VoiceNoteRow[]>;
  /** Every note written since `since` (ISO), newest first, for the weekly summary. */
  memoryEvents(userId: string, since: string): Promise<MemoryEvent[]>;
  /** An edit's own words for its captions (read as the founder, under RLS); null when the edit is not theirs. */
  videoSource(userId: string, clipId: string): Promise<VideoSource | null>;
  /** One caption for one edit and profile (`cmo_save_caption`, which checks it again); a founder's edit is kept. */
  saveCaption(userId: string, runId: string, clipId: string, profile: string, text: string, title: string | null, gen: Record<string, unknown>): Promise<void>;
  /** Memory tier 0: the founder's active rules (`cmo_corrections`), newest first. */
  corrections(userId: string): Promise<string[]>;
  /** cmo-review-3 2.2: a rating round, and the rules the job proposes from it (no card each; the sheet accepts them). */
  ratingRound(userId: string, round: string): Promise<DraftRating[]>;
  proposeRatingRules(userId: string, round: string, rules: string[]): Promise<number>;
  /** The latest lesson for each topic. */
  lessons(userId: string): Promise<Lesson[]>;
  saveLessons(userId: string, runId: string, week: string, lessons: { topic: MemoryTopic; body: string }[]): Promise<number>;
  /** The goal for the week starting `week` (Monday), whatever its status. */
  goal(userId: string, week: string): Promise<Goal | null>;
  /** What happened since `since` (ISO), counted per goal metric. */
  weekResults(userId: string, since: string): Promise<WeekResults>;
  /** Proposes a goal for the founder to approve; null when that week's goal is already approved. */
  proposeGoal(userId: string, runId: string, week: string, goal: { goal: string; metric: GoalMetric; target: number }): Promise<Goal | null>;
  recordGoalResult(userId: string, week: string, result: number): Promise<boolean>;
  items(userId: string, filter: { statuses?: ItemStatus[]; since?: string; department?: ItemRow["department"]; limit?: number }): Promise<ItemRow[]>;
  planWeek(userId: string, runId: string, items: PlanItem[]): Promise<number>;
  /** The founder's posting plan (`profiles.posting_plan`), else the default for their connected accounts. */
  postingPlan(userId: string): Promise<PostingPlan>;
  /** Queues the drafts of this plan's posts due today, one per platform (`schedule.ts`); returns how many. */
  queueDueDrafts(run: QueuedRun, today: string): Promise<number>;
  /** The post a rewrite starts from: its core text, while it can still be rewritten (in review or approved, not posted). */
  variantSource(userId: string, itemId: string): Promise<{ text: string; platform: string } | null>;
  /** One platform's rewrite of a post (`cmo_save_variant`, which checks the length again); a new one replaces the old. */
  saveVariant(userId: string, runId: string, itemId: string, platform: string, text: string, gen: Record<string, unknown>): Promise<void>;
  /** `platform`: a new item's platform (a post the founder asked for on LinkedIn or Threads); X when absent. */
  saveDraft(userId: string, runId: string, itemId: string | null, idea: string, body: Record<string, unknown>, priority: ItemRow["priority"], platform?: string): Promise<ItemRow>;
  /** Thread links that already became cards (dismissed ones too): W4 never offers them again. */
  seenUrls(userId: string): Promise<Set<string>>;
  /**
   * The founder's last finished scans (2026-11-25): what they searched, so the next one searches something else, and
   * the threads they scored and passed over, so it does not score them again.
   */
  recentScans(userId: string): Promise<{ queries: string[]; rejected: string[] }>;
  /**
   * Everyone the founder already has a card for, as `personKey`s (`cmo_seen_authors`): W4 never makes a second card for
   * a person, whether open, replied to, messaged, not interested or not a fit.
   */
  seenAuthors(userId: string): Promise<Set<string>>;
  saveOpportunities(userId: string, runId: string, items: Opportunity[]): Promise<number>;
  /** Wave 3 A2: the scan's Library lines (`cmo_save_library`); returns how many were saved or updated. */
  saveLibrary(userId: string, runId: string, items: LibrarySaveItem[]): Promise<number>;
  /** The founder's Library theme names, most used first (`cmo_library_theme_names`), for the scan to reuse. */
  libraryThemeNames(userId: string, limit?: number): Promise<string[]>;
  /** B3: themes with entries posted (or saved) in the last `days`, most entries first, five newest entries each. */
  libraryTopThemes(userId: string, days?: number, limit?: number): Promise<LibraryTopTheme[]>;
  /**
   * A Sales conversation of this founder as a post's source (the chat's "write a post from that thread", owner
   * 2026-11-24): its Library line, never its title or author. Null for another founder's id or one with no Library line.
   */
  opportunitySource(userId: string, opportunityId: string): Promise<PostSource | null>;
  /**
   * A planned post with nothing real to write it from is skipped (`cmo_news_skip_item`, reason `no_source`), so it does
   * not take a later day's draft. False when the item is no longer planned, or not this run's.
   */
  skipUnwritten(userId: string, runId: string, itemId: string): Promise<boolean>;
  /** The idea a draft gave its own item: the morning fill's, or a planned one whose idea left the Library (`cmo_day_fill_idea`). */
  saveDayFillIdea(userId: string, runId: string, itemId: string, idea: string): Promise<boolean>;
  /**
   * Wave 3 A3: the scan's reach checks (`cmo_save_reach`). SQL works the level out from the checks (Hacker News never
   * has DMs) and keeps a `dm` draft only for a DM-ready person without one, at most 20 a day.
   */
  saveReach(userId: string, runId: string, items: ReachSaveItem[]): Promise<number>;
  /** One nudge for a person replied to 4+ days ago with no answer (`cmo_save_nudge`); false when not due. */
  saveNudge(userId: string, runId: string, opportunityId: string, text: string): Promise<boolean>;
  /** `reply-outcomes` saw an answer: replied → answered back (`cmo_mark_answered_back`), never backwards. */
  markAnsweredBack(userId: string, opportunityId: string): Promise<boolean>;
  /** B2: people replied to 4+ days ago, no answer seen and no nudge yet, oldest reply first (`cmo_nudges_due`). */
  nudgesDue(userId: string, limit?: number): Promise<NudgeDue[]>;
  /** Free scan A5: the founder's cards still in review with no reply yet (`reply = ''`, not skipped), newest first. */
  undraftedOpportunities(userId: string, limit: number): Promise<UndraftedOpportunity[]>;
  /** Fills one undrafted card's reply (`cmo_save_opportunity_reply`); `rule` may only tighten it to help only. */
  saveOpportunityReply(
    userId: string,
    runId: string,
    id: string,
    reply: string,
    gen: { model: string; prompt_version: string },
    rule?: { rule: "no_product_mention"; why: string },
  ): Promise<boolean>;
  /** An undrafted card whose community now says stay out becomes `skip` (`cmo_mark_opportunity_skip`). */
  markOpportunitySkip(userId: string, runId: string, id: string, why: string): Promise<boolean>;
  /** P5 R1: a subreddit's cached verdict (any age; the scan decides what is fresh), and saving a new one. */
  subredditRule(subreddit: string): Promise<SubredditRule | null>;
  /** Cold outreach: the site the founder onboarded with (newest `onboard` run) and their time zone. */
  outreachSource(userId: string): Promise<{ site: string | null; timezone: string | null }>;
  /**
   * Cold outreach: writes the zones read from the site (`outreach_zones_from_ferreto`; false once the founder edited
   * theirs) and starts the first radar run now (`outreach_radar_start`, any hour), or the one free look at three people
   * for an account without a plan (`outreach_radar_preview`).
   */
  saveOutreachZones(
    userId: string,
    zones: OutreachZone[],
    location: string | null,
    places?: { scope: OutreachPlaceName[]; office: OutreachPlaceName | null },
  ): Promise<{ saved: boolean; started: boolean }>;
  /**
   * Cold outreach spec 04: people waiting without a first email, newest first (`person`: only that one, for "write it
   * again"); saving one draft (`outreach_draft_save`: false when the founder decided or edited first); and queueing the
   * next run when people are left (`outreach_drafts_start`).
   */
  outreachDraftTargets(userId: string, limit: number, person?: string, task?: string): Promise<OutreachDraftTarget[]>;
  /** The radar run of the free look before the paywall: without a plan, only its people are written to. */
  outreachPreviewTask(userId: string): Promise<string | null>;
  saveOutreachDraft(userId: string, personId: string, subject: string, body: string, look: OutreachLook): Promise<boolean>;
  queueOutreachDrafts(userId: string, after: string): Promise<boolean>;
  /** Follow-ups that are due and not written yet (`outreach_followup_targets`). */
  outreachFollowUpTargets(userId: string, limit: number): Promise<OutreachFollowUpTarget[]>;
  /** `outreach_followup_save`: an empty body says there was nothing new; false when they wrote back or it went out. */
  saveOutreachFollowUp(userId: string, personId: string, step: number, body: string): Promise<boolean>;
  /** A reply that waits for an answer; null when the conversation closed or they wrote again since. */
  outreachReplyTarget(userId: string, replyId: string): Promise<OutreachReplyTarget | null>;
  /** `outreach_reply_draft_save`: false when the conversation moved on meanwhile. */
  saveOutreachReply(userId: string, replyId: string, body: string): Promise<boolean>;
  saveSubredditRule(rule: Omit<SubredditRule, "read_at">): Promise<void>;
  salesSettings(userId: string): Promise<SalesSettings>;
  /** The account has a plan or credits left (SQL `cmo_paid`): a free scan of an unpaid account writes no drafts. */
  paid(userId: string): Promise<boolean>;
  /**
   * The two switches on the agents' pages (`profiles.agents_paused`, `profiles.agents_own_posts`). The posting plan
   * already reads a paused channel as 0 (`activeOnly`); a job needs these for what the plan does not carry: whether
   * a Reddit post asked for by hand is refused, and which channels get slots of their own (`dayTargets`).
   */
  agentFlags(userId: string): Promise<AgentFlags>;
  /** Product mentions in the founder's last ten posted replies (SQL `sales_mention_count_for`). */
  recentMentions(userId: string): Promise<number>;
  /** Drafts already handed out that may name the product and still wait on the founder: they count toward the rule. */
  waitingMentions(userId: string): Promise<number>;
  /** Puts the run back in the queue for `seconds` seconds; false when it was claimed again. */
  defer(run: QueuedRun, seconds: number, steps: Step[]): Promise<boolean>;
  /** W7: saves what was learned; reads the latest (Planner, X writer, CMO chat). */
  saveInsight(userId: string, runId: string, body: CompetitorInsight): Promise<void>;
  latestInsight(userId: string): Promise<CompetitorInsight | null>;
  /** P5 R2: niche video research, saved as `cmo_insights.kind = 'niche_video'`; Writer's video brief reads the latest. */
  saveNicheInsight(userId: string, runId: string, body: NicheVideoInsight): Promise<void>;
  latestNicheInsight(userId: string): Promise<NicheVideoInsight | null>;
  /** W6-lite: numbers for posted posts; only the founder's own `published` posts. */
  saveMetrics(userId: string, rows: MetricRow[]): Promise<number>;
  /** P6 A1: published slots Zernio can measure, newest first (SQL `cmo_zernio_posts`). */
  zernioPosts(userId: string, since: string): Promise<ZernioPostRow[]>;
  /** The founder's time zone (Settings). */
  timezone(userId: string): Promise<string>;
  /** What the weekly review compares: each published post on each channel, with its first settled reading before `until`. */
  reviewPosts(userId: string, until: string): Promise<ReviewPost[]>;
  /** Keeps the week's review; a second run of the same week replaces it. */
  saveWeeklyReview(userId: string, runId: string, review: WeeklyReview): Promise<void>;
  /** The newest review of the last two weeks; null when there is none, or it cannot be read. */
  latestReview(userId: string): Promise<WeeklyReview | null>;
  /** Every idea of the founder, whatever became of it: a new one must not repeat one used or removed. */
  ingredients(userId: string): Promise<Ingredient[]>;
  /** Saves new ideas and tidies the shelves (SQL `cmo_add_ingredients`); returns how many are new. */
  addIngredients(userId: string, runId: string, rows: NewIngredient[]): Promise<number>;
  /** P6 A1: the founder's Zernio profile and connected accounts; no profile = nothing connected. */
  connectedAccounts(userId: string): Promise<{ zernioProfileId: string | null; accounts: ConnectedAccountRow[] }>;
  saveAccountMetrics(userId: string, rows: AccountMetricRow[]): Promise<number>;
  /** P6 A2: recomputes the founder's best hours from their numbers (SQL `best_slots_refresh`); returns hours stored. */
  refreshBestSlots(userId: string): Promise<number>;
  /** P6 A3: replies three days old and never checked. */
  replyOutcomesDue(userId: string, limit: number): Promise<ReplyOutcomeDue[]>;
  /** P6 A3: stores one check (once); false when it was already checked. */
  saveReplyOutcome(userId: string, outcomeId: string, check: { status: "found" | "not_found" | "gone"; votes: number | null; replies: number | null }): Promise<boolean>;
}

/** The UTC date as YYYY-MM-DD, plus `offset` days. A founder's today is `founderClock`, not this. */
export function isoDay(offset = 0, from = new Date()): string {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + offset));
  return d.toISOString().slice(0, 10);
}
