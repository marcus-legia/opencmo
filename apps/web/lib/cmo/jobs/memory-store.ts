/**
 * An in-memory `CmoStore` for checks and evals: the same job code runs against it without
 * Supabase. Not `server-only`, so `tsx` scripts can import it.
 */

import { stocked, type Ingredient } from "../ingredients";
import type { LibrarySaveItem, LibraryTopTheme } from "../library";
import { personKey, reachLevel, type ReachCheck, type ReachLevel } from "../reach";
import type { VideoSource } from "../writer/types";
import { latestPerTopic } from "./context";
import { isoDay, type CmoStore, type DraftRating, type CompetitorInsight, type ConnectedAccountRow, type ReplyOutcomeDue, type MetricRow, type ZernioPostRow, type NicheVideoInsight, type SalesSettings, type SubredditRule, type OutreachZone, type OutreachPlaceName, type OutreachDraftTarget, OutreachFollowUpTarget, type OutreachLook, OutreachReplyTarget, type Documents, type Goal, type ItemRow, type Lesson, type MemoryEvent, type Opportunity, type PostSource, type QueuedRun, type Step, type VoiceNoteRow, type WeekResults } from "./types";
import type { ReviewPost, WeeklyReview } from "../weekly-review";
import type { AccountMetricRow } from "./metrics-source";
import { chosenChannels, defaultPostingPlan, type PostingPlan } from "../posting-plan";
import type { AgentChannel } from "../agent-flags";
import { postProfile } from "../platforms";
import { SALES_PLATFORMS } from "../social/conversations";
import { recentFrom } from "./recent-scans";

export type RunState = QueuedRun & { status: string; steps: Step[]; error: string | null; output: unknown; notBefore?: number };

export function memoryStore(docs: Documents, memories: string[] = ["Skipped the X post \"Pricing\": too salesy"], events: MemoryEvent[] = [], corrections: string[] = []) {
  /** Voice notes as `voice_notes_for` would return them; tests push rows here, newest first. */
  const voice: VoiceNoteRow[] = [];
  /** Edits a caption run can read, and the captions it saved (`edited`: the founder's own, never overwritten). */
  const videos: VideoSource[] = [];
  /** One platform's rewrite of a post (`post_variants`). */
  const variants: { runId: string; itemId: string; platform: string; text: string; gen: Record<string, unknown> }[] = [];
  /** Photo posts' captions, by post id. */
  const captions: { runId: string; clipId: string; profile: string; text: string; title: string | null; gen: Record<string, unknown>; edited: boolean }[] = [];
  const lessons: Lesson[] = [];
  const goals: Goal[] = [];
  const results: WeekResults = { posts: 0, replies: 0, views: 0 };
  const runs: RunState[] = [];
  const items: ItemRow[] = [];
  const opps: Opportunity[] = [];
  /** Library lines by conversation url, as `cmo_save_library` keeps them (one per conversation, themes by name). */
  const library = new Map<string, LibrarySaveItem & { theme: string }>();
  /** People by conversation url (the memory store uses the url as the opportunity id), as A3's columns keep them. */
  const people = new Map<string, { level: ReachLevel; reach: ReachCheck; dm: string | null; dmAt: number | null; nudge: string | null; status: string; repliedAt: number | null }>();
  const person = (url: string) => {
    let p = people.get(url);
    if (!p) people.set(url, (p = { level: "reply_first", reach: {} as ReachCheck, dm: null, dmAt: null, nudge: null, status: "found", repliedAt: null }));
    return p;
  };
  /** URLs of cards the founder already decided (replied or dismissed): no reply is written for them. */
  const decided = new Set<string>();
  const rules = new Map<string, SubredditRule>();
  /** Cold outreach: the founder's site, and the zones Ferreto wrote (`edited`: the founder's own list, never rewritten). */
  const outreach: {
    site: string | null; timezone: string | null; edited: boolean; zones: OutreachZone[]; location: string | null; started: number;
    places?: { scope: OutreachPlaceName[]; office: OutreachPlaceName | null } | null;
    /** Spec 04: people waiting for a first email, the drafts saved (by person id), ids the founder edited, runs queued. */
    waiting: OutreachDraftTarget[]; drafts: Map<string, { subject: string; body: string }>; edited_drafts: Set<string>; queued: string[];
    /** What each card says, and the run of the free look (null: none). */
    looks: Map<string, OutreachLook>; preview: string | null;
    /** Replies that wait for an answer (by reply id), and the answers saved. */
    replies: Map<string, OutreachReplyTarget>; answers: Map<string, string>;
    /** People whose next follow-up is due, and what was saved for them ("" is nothing new). */
    silent: OutreachFollowUpTarget[]; followUps: Map<string, string>;
  } = {
    site: null, timezone: null, edited: false, zones: [], location: null, started: 0,
    waiting: [], drafts: new Map(), edited_drafts: new Set(), queued: [], looks: new Map(), preview: null,
    replies: new Map(), answers: new Map(), silent: [], followUps: new Map(),
  };
  const salesSettings: SalesSettings = { excluded: [], pairs: [], platforms: [...SALES_PLATFORMS], cadence: "mwf" };
  const mentions = { used: 0 };
  /** The account's plan (`cmo_paid`); checks flip it to run a free scan. */
  const account = { paid: true };
  const insights: CompetitorInsight[] = [];
  const niche: NicheVideoInsight[] = [];
  const metrics: MetricRow[] = [];
  const reviewPosts: ReviewPost[] = [];
  const reviews: WeeklyReview[] = [];
  const ingredients: Ingredient[] = [];
  const settings = { timezone: "UTC" };
  const zernio: { profileId: string | null; accounts: ConnectedAccountRow[]; posts: ZernioPostRow[]; days: AccountMetricRow[] } = {
    profileId: null,
    accounts: [],
    posts: [],
    days: [],
  };
  /** cmo-review-3 2.2: rating rounds by id, and the rules each one proposed. */
  const ratings = new Map<string, DraftRating[]>();
  const ratingRules = new Map<string, string[]>();
  const replies: (ReplyOutcomeDue & { check?: { status: string; votes: number | null; replies: number | null } })[] = [];
  /** The founder's saved posting plan; null = never chosen, the default for the connected accounts applies.
   *  `paused`: the channels switched off on their agents' pages (`profiles.agents_paused`). */
  const posting: { plan: PostingPlan | null; paused?: AgentChannel[]; ownPosts?: AgentChannel[] } = { plan: null };
  /** As `post_sources_clean`: at most 5, each the founder's conversation (the memory id is its url), trimmed. */
  const cleanSources = (value: unknown): PostSource[] | null => {
    if (!Array.isArray(value)) return null;
    const kept = value
      .filter((s): s is PostSource => !!s && typeof s === "object")
      .filter((s) => opps.some((o) => o.url === s.opportunityId) && typeof s.summary === "string" && s.summary.trim().length >= 1 && s.summary.trim().length <= 200
        && (SALES_PLATFORMS as readonly string[]).includes(s.platform) && (s.community ?? "").length <= 120)
      .slice(0, 5)
      .map((s) => ({ opportunityId: s.opportunityId, summary: s.summary.trim(), platform: s.platform, community: s.community ?? "" }));
    return kept.length ? kept : null;
  };
  let seq = 0;
  const id = () => `id-${++seq}`;
  const store: CmoStore = {
    async claim(runId) {
      const run = runs.find((r) => r.status === "queued" && (!runId || r.id === runId) && (!r.notBefore || r.notBefore <= Date.now()));
      if (!run) return null;
      run.status = "running";
      run.attempt += 1;
      return { id: run.id, user_id: run.user_id, kind: run.kind, input: run.input, attempt: run.attempt, ...(run.credits !== undefined ? { credits: run.credits } : {}) };
    },
    async step(run, steps) {
      const r = runs.find((x) => x.id === run.id)!;
      if (r.attempt !== run.attempt || r.status !== "running") return false;
      r.steps = steps.map((s) => ({ ...s }));
      return true;
    },
    async complete(run, ok, output, error) {
      const r = runs.find((x) => x.id === run.id)!;
      r.status = ok ? "done" : "failed";
      r.output = output;
      r.error = error;
      return true;
    },
    documents: async () => stocked(docs, ingredients.filter((i) => i.status === "new" || i.status === "used")),
    memories: async () => memories,
    voiceNotes: async (_u, limit) => voice.slice(0, limit),
    videoSource: async (_u, clipId) => videos.find((video) => video.clipId === clipId) ?? null,
    async saveCaption(_u, runId, clipId, profile, text, title, gen) {
      const at = captions.findIndex((c) => c.clipId === clipId && c.profile === profile);
      if (at >= 0 && captions[at]!.edited) return;
      const row = { runId, clipId, profile, text, title, gen, edited: false };
      if (at >= 0) captions[at] = row;
      else captions.push(row);
    },
    memoryEvents: async () => events,
    corrections: async () => corrections,
    ratingRound: async (_u, round) => ratings.get(round) ?? [],
    async proposeRatingRules(_u, round, rules) {
      if (!ratings.has(round)) throw new Error("No ratings in this round.");
      if (ratingRules.has(round)) return 0;
      const kept = rules.slice(0, 5).map((r) => r.trim()).filter((r) => r.length >= 3 && r.length <= 200);
      ratingRules.set(round, kept);
      return kept.length;
    },
    lessons: async () => latestPerTopic([...lessons].sort((a, b) => b.week.localeCompare(a.week))),
    goal: async (_u, week) => goals.find((g) => g.week === week) ?? null,
    weekResults: async () => ({ ...results }),
    async proposeGoal(_u, _run, week, goal) {
      const at = goals.findIndex((g) => g.week === week);
      if (at >= 0 && goals[at]!.status === "approved") return null;
      if (at >= 0) goals.splice(at, 1);
      const row: Goal = { id: id(), week, ...goal, status: "proposed", result: null };
      goals.push(row);
      return row;
    },
    async recordGoalResult(_u, week, result) {
      const goal = goals.find((g) => g.week === week && g.status === "approved");
      if (goal) goal.result = result;
      return Boolean(goal);
    },
    async saveLessons(_u, _run, week, list) {
      for (const l of list) {
        const at = lessons.findIndex((x) => x.week === week && x.topic === l.topic);
        if (at >= 0) lessons.splice(at, 1);
        lessons.push({ week, topic: l.topic, body: l.body });
      }
      return list.length;
    },
    async items(_u, f) {
      return items.filter((i) => (!f.statuses || f.statuses.includes(i.status)) && (!f.department || i.department === f.department));
    },
    async planWeek(_u, runId, plan) {
      for (let i = items.length - 1; i >= 0; i--) if (items[i].status === "planned" && items[i].body?.source !== "founder" && !items[i].body?.moved) items.splice(i, 1);
      for (const p of plan) {
        const { targets, slot, sources, planned_from, angle, plan, source, ...item } = p;
        // As `cmo_plan_week` writes it: a post keeps its slot's platforms in `body.targets` and its index in `body.slot`,
        // and its valid Library sources in `body.sources`.
        const kept = item.department === "post" ? cleanSources(sources) : null;
        const body = {
          ...(targets?.length ? { targets, ...(slot === undefined ? {} : { slot }) } : {}),
          ...(kept ? { sources: kept } : item.department === "post" && planned_from ? { planned_from } : {}),
          ...(angle ? { angle } : {}),
          ...(plan ? { plan } : {}),
          ...(source ? { source } : {}),
        };
        items.push({ id: id(), run_id: runId, ...item, status: "planned", priority: "medium", body, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: new Date().toISOString() });
      }
      return plan.length;
    },
    postingPlan: async () => posting.plan ?? defaultPostingPlan(zernio.accounts.map((a) => a.platform), chosenChannels(docs.post_plan)),
    async queueDueDrafts(run, today) {
      // As `enqueueDueDrafts`: one run per due item, at most ten a day (X takes ten since 2026-11-30), and none past
      // the backlog guard of ten drafts in review.
      const waiting = items.filter((i) => i.department === "post" && i.status === "in_review").length;
      const due = items.filter((i) => i.run_id === run.id && i.department === "post" && i.status === "planned" && i.day <= today)
        .slice(0, Math.min(10, Math.max(0, 10 - waiting)));
      for (const item of due) enqueue("post_draft", { source: "schedule", loop: "daily-post-draft", item_id: item.id });
      return due.length;
    },
    async variantSource(_u, itemId) {
      const item = items.find((i) => i.id === itemId && i.department === "post" && (i.status === "in_review" || i.status === "approved"));
      return item && typeof item.body.text === "string" ? { text: item.body.text, platform: item.platform } : null;
    },
    async saveVariant(_u, runId, itemId, platform, text, gen) {
      const at = variants.findIndex((v) => v.itemId === itemId && v.platform === platform);
      const row = { runId, itemId, platform, text, gen };
      if (at >= 0) variants[at] = row;
      else variants.push(row);
    },
    async saveDraft(_u, runId, itemId, idea, body, priority, platform) {
      let item = itemId ? items.find((i) => i.id === itemId) : undefined;
      if (!item) {
        // As `cmo_save_draft`: a new item takes the post profile's label ("LinkedIn"), X when none is given.
        const label = platform ? postProfile(platform).label : "X";
        item = { id: id(), run_id: runId, department: "post", platform: label, day: isoDay(), idea, reason: "", status: "planned", priority, body: {}, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: new Date().toISOString() };
        items.push(item);
      }
      // As `cmo_save_draft`: the draft keeps the planner's targets and slot, and whose idea it is, so the post still goes to every platform.
      const kept = Object.fromEntries(Object.entries(item.body).filter(([k]) => k === "targets" || k === "slot" || k === "source"));
      // The draft's own sources win; one that sends none keeps the plan's.
      const sources = cleanSources(body.sources) ?? cleanSources(item.body.sources);
      const { sources: _drop, ...rest } = body;
      Object.assign(item, { status: "in_review", body: { ...rest, ...kept, ...(sources ? { sources } : {}) }, priority, run_id: runId });
      return item;
    },
    seenUrls: async () => new Set(opps.map((o) => o.url)),
    recentScans: async (userId) =>
      recentFrom(runs.filter((r) => r.kind === "reddit_scan" && r.status === "done" && (!r.user_id || r.user_id === userId)).slice(-5).reverse()),
    seenAuthors: async () => new Set(opps.map((o) => personKey(o.platform ?? "reddit", o.author)).filter((k): k is string => k !== null)),
    subredditRule: async (name) => rules.get(name.toLowerCase()) ?? null,
    async saveSubredditRule(rule) {
      rules.set(rule.subreddit.toLowerCase(), { ...rule, subreddit: rule.subreddit.toLowerCase(), read_at: new Date().toISOString() });
    },
    salesSettings: async () => salesSettings,
    outreachSource: async () => ({ site: outreach.site, timezone: outreach.timezone }),
    async saveOutreachZones(_u, zones, location, places) {
      if (!outreach.edited) {
        outreach.zones = zones;
        outreach.location ??= location;
        outreach.places = places ?? null;
      }
      outreach.started += 1;
      return { saved: !outreach.edited, started: true };
    },
    outreachDraftTargets: async (_u, limit, person) =>
      outreach.waiting.filter((p) => !outreach.drafts.has(p.id) && (!person || p.id === person)).slice(0, limit),
    outreachPreviewTask: async () => outreach.preview,
    async saveOutreachDraft(_u, personId, subject, body, look) {
      if (outreach.edited_drafts.has(personId) || !outreach.waiting.some((p) => p.id === personId)) return false;
      outreach.drafts.set(personId, { subject, body });
      outreach.looks.set(personId, look);
      return true;
    },
    outreachFollowUpTargets: async (_u, limit) => outreach.silent.filter((p) => !outreach.followUps.has(p.id)).slice(0, limit),
    async saveOutreachFollowUp(_u, personId, _step, body) {
      if (!outreach.silent.some((p) => p.id === personId)) return false;
      outreach.followUps.set(personId, body);
      return true;
    },
    outreachReplyTarget: async (_u, id) => outreach.replies.get(id) ?? null,
    async saveOutreachReply(_u, id, body) {
      if (!outreach.replies.has(id)) return false;
      outreach.answers.set(id, body);
      return true;
    },
    async queueOutreachDrafts(_u, after) {
      if (!outreach.waiting.some((p) => !outreach.drafts.has(p.id))) return false;
      outreach.queued.push(after);
      return true;
    },
    paid: async () => account.paid,
    agentFlags: async () => ({ paused: posting.paused ?? [], ownPosts: posting.ownPosts ?? [] }),
    recentMentions: async () => mentions.used,
    // Saved threads here are never decided, so every mention draft still waits.
    waitingMentions: async () => opps.filter((o) => o.rule === "safe" || o.rule === "requires_disclosure").length,
    // Cards are keyed by URL here: the memory store has no row ids.
    undraftedOpportunities: async (_u, limit) =>
      opps
        .filter((o) => o.reply === "" && o.rule !== "skip" && !decided.has(o.url))
        .reverse()
        .slice(0, limit)
        .map((o) => ({
          id: o.url,
          url: o.url,
          platform: o.platform ?? "reddit",
          community: o.community,
          title: o.title,
          author: o.author,
          snippet: o.snippet,
          posted_at: o.posted_at,
          comments: o.comments,
          rule: o.rule ?? "not_verified",
          rule_why: o.rule_why ?? null,
        })),
    async saveOpportunityReply(_u, runId, id, reply, gen, rule) {
      if (!runs.some((r) => r.id === runId)) throw new Error("cmo_save_opportunity_reply: Run not found.");
      const card = opps.find((o) => o.url === id && o.reply === "" && o.rule !== "skip" && !decided.has(o.url));
      if (!card || !reply.trim()) return false;
      Object.assign(card, { reply: reply.trim().slice(0, 3000), gen }, rule ? { rule: rule.rule, rule_why: rule.why.slice(0, 200) } : {});
      return true;
    },
    async markOpportunitySkip(_u, runId, id, why) {
      if (!runs.some((r) => r.id === runId)) throw new Error("cmo_mark_opportunity_skip: Run not found.");
      const card = opps.find((o) => o.url === id && o.reply === "" && o.rule !== "skip" && !decided.has(o.url));
      if (!card) return false;
      Object.assign(card, { rule: "skip", rule_why: why.trim().slice(0, 200) || null });
      return true;
    },
    async libraryThemeNames(_u, limit = 30) {
      const counts = new Map<string, number>();
      for (const e of library.values()) counts.set(e.theme, (counts.get(e.theme) ?? 0) + 1);
      return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
    },
    async saveReach(_u, runId, list) {
      if (!runs.some((r) => r.id === runId)) throw new Error("cmo_save_reach: Run not found.");
      let saved = 0;
      for (const item of list) {
        const opp = opps.find((o) => o.url === item.url);
        if (!opp) continue;
        const p = person(item.url);
        const reach = { ...item.reach, dmAllowed: item.reach.dmAllowed && (opp.platform ?? "reddit") !== "hn" };
        p.reach = reach;
        p.level = reachLevel(reach);
        const today = [...people.values()].filter((x) => x.dmAt !== null && Date.now() - x.dmAt < 86_400_000).length;
        if (item.dm?.trim() && p.level !== "reply_first" && !p.dm && today < 20) Object.assign(p, { dm: item.dm.trim().slice(0, 1000), dmAt: Date.now() });
        saved += 1;
      }
      return saved;
    },
    async saveNudge(_u, runId, id, text) {
      if (!runs.some((r) => r.id === runId)) throw new Error("cmo_save_nudge: Run not found.");
      const p = people.get(id);
      if (!p || !text.trim() || p.status !== "replied" || p.nudge || !p.repliedAt || Date.now() - p.repliedAt < 4 * 86_400_000) return false;
      p.nudge = text.trim().slice(0, 1000);
      return true;
    },
    async nudgesDue(_u, limit = 10) {
      return [...people.entries()]
        .filter(([, p]) => p.status === "replied" && !p.nudge && p.repliedAt !== null && Date.now() - p.repliedAt > 4 * 86_400_000)
        .sort((a, b) => a[1].repliedAt! - b[1].repliedAt!)
        .slice(0, limit)
        .flatMap(([url]) => {
          const o = opps.find((x) => x.url === url);
          return o ? [{ opportunity_id: url, url, platform: o.platform ?? "reddit", community: o.community, title: o.title, snippet: o.snippet, reply: o.reply || null, posted_at: o.posted_at }] : [];
        });
    },
    async markAnsweredBack(_u, id) {
      const p = people.get(id);
      if (!p || p.status !== "replied") return false;
      p.status = "answered_back";
      return true;
    },
    async opportunitySource(_u, opportunityId) {
      // As `libraryTopThemes`: the memory Library keys lines by url, and the url is the opportunity id.
      const line = library.get(opportunityId);
      const opp = opps.find((o) => o.url === opportunityId);
      return line && opp ? { opportunityId, summary: line.summary, platform: opp.platform ?? "reddit", community: opp.community } : null;
    },
    async skipUnwritten(userId, runId, itemId) {
      // As `cmo_news_skip_item`: a running draft of this founder that names this item, or names none.
      const item = items.find((i) => i.id === itemId && i.department === "post" && i.status === "planned");
      const run = runs.find((r) => r.id === runId && r.user_id === userId && r.kind === "post_draft" && r.status === "running");
      if (!item || !run || (run.input?.item_id != null && run.input.item_id !== itemId)) return false;
      item.status = "skipped";
      item.decided_at = new Date().toISOString();
      item.body = { ...(item.body ?? {}), skip_reason: "no_source" };
      return true;
    },
    async saveDayFillIdea(userId, runId, itemId, idea) {
      // As `cmo_day_fill_idea`: a running draft of this founder, the fill's own planned item, a non-empty idea.
      const item = items.find((i) => i.id === itemId && i.department === "post" && i.status === "planned" && (i.body?.planned_from === "day_fill" || i.body?.plan));
      const run = runs.find((r) => r.id === runId && r.user_id === userId && r.kind === "post_draft" && r.status === "running");
      const text = Array.from(idea.trim()).slice(0, 300).join("");
      if (!item || !run || !text || (run.input?.item_id != null && run.input.item_id !== itemId)) return false;
      item.idea = text;
      return true;
    },
    async libraryTopThemes(_u, days = 14, limit = 5) {
      // The memory Library keys lines by url; the opportunity id is the url there too (as `saveOpportunityReply`).
      const since = Date.now() - days * 86_400_000;
      const byTheme = new Map<string, LibraryTopTheme>();
      for (const [url, line] of library) {
        const opp = opps.find((o) => o.url === url);
        if (!opp || (opp.posted_at && Date.parse(opp.posted_at) <= since)) continue;
        const theme = byTheme.get(line.theme) ?? { id: `theme-${line.theme}`, name: line.theme, count: 0, entries: [] };
        theme.count += 1;
        theme.entries.push({ opportunityId: url, summary: line.summary, platform: opp.platform ?? "reddit", community: opp.community, postedAt: opp.posted_at, quotes: line.quotes });
        byTheme.set(line.theme, theme);
      }
      const newest = (a: { postedAt: string | null }, b: { postedAt: string | null }) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "");
      return [...byTheme.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, limit)
        .map((t) => ({ ...t, entries: t.entries.sort(newest).slice(0, 5) }));
    },
    async saveLibrary(_u, runId, list) {
      if (!runs.some((r) => r.id === runId)) throw new Error("cmo_save_library: Run not found.");
      let saved = 0;
      for (const item of list) {
        if (!item.summary.trim() || !opps.some((o) => o.url === item.url)) continue;
        const theme = item.theme.trim().replace(/\s+/g, " ").slice(0, 80) || "Other";
        const known = [...library.values()].find((e) => e.theme.toLowerCase() === theme.toLowerCase())?.theme ?? theme;
        library.set(item.url, { ...item, theme: known, summary: item.summary.trim().slice(0, 200), quotes: item.quotes.slice(0, 4) });
        saved += 1;
      }
      return saved;
    },
    async saveOpportunities(_u, runId, list) {
      // As `cmo_save_opportunities`: a card with no draft is kept only by the account's free scan (priced 0).
      const free = runs.some((r) => r.id === runId && r.credits === 0);
      // And one card per person (20270204010000): an author already met, or met earlier in this save, is skipped.
      const fresh: Opportunity[] = [];
      for (const o of list) {
        if (opps.some((x) => x.url === o.url) || !(o.rule === "skip" || o.reply.length > 0 || free)) continue;
        const key = personKey(o.platform ?? "reddit", o.author);
        if (key && opps.some((x) => personKey(x.platform ?? "reddit", x.author) === key)) continue;
        opps.push(o);
        fresh.push(o);
      }
      return fresh.length;
    },
    async defer(run, seconds, steps) {
      const r = runs.find((x) => x.id === run.id)!;
      if (r.attempt !== run.attempt || r.status !== "running") return false;
      Object.assign(r, { status: "queued", attempt: Math.max(0, r.attempt - 1), notBefore: Date.now() + seconds * 1000, steps: steps.map((s) => ({ ...s })) });
      return true;
    },
    async saveInsight(_u, _run, body) {
      insights.push(body);
    },
    latestInsight: async () => insights.at(-1) ?? null,
    async saveNicheInsight(_u, _run, body) {
      niche.push(body);
    },
    latestNicheInsight: async () => niche.at(-1) ?? null,
    async saveMetrics(_u, rows) {
      const ok = rows.filter(
        (row) =>
          (row.source === "zernio" && zernio.posts.some((p) => p.item_id === row.item_id)) ||
          (row.source !== "zernio" && items.some((i) => i.id === row.item_id && i.status === "published")),
      );
      metrics.push(...ok);
      return ok.length;
    },
    zernioPosts: async (_u, since) => zernio.posts.filter((p) => p.published_at >= since),
    connectedAccounts: async () => ({ zernioProfileId: zernio.profileId, accounts: zernio.profileId ? zernio.accounts : [] }),
    async saveAccountMetrics(_u, rows) {
      const ok = rows.filter((r) => zernio.accounts.some((a) => a.id === r.social_account_id));
      for (const r of ok) {
        const i = zernio.days.findIndex((d) => d.social_account_id === r.social_account_id && d.day === r.day);
        if (i >= 0) zernio.days[i] = r;
        else zernio.days.push(r);
      }
      return ok.length;
    },
    timezone: async () => settings.timezone,
    reviewPosts: async () => [...reviewPosts],
    async saveWeeklyReview(_u, _run, review) {
      const i = reviews.findIndex((r) => r.week === review.week);
      if (i >= 0) reviews[i] = review;
      else reviews.push(review);
    },
    latestReview: async () => [...reviews].sort((a, b) => b.week.localeCompare(a.week))[0] ?? null,
    ingredients: async () => [...ingredients],
    async addIngredients(_u, _run, rows) {
      const fresh = rows.filter((r) => !ingredients.some((i) => i.line.toLowerCase() === r.line.toLowerCase()));
      for (const r of fresh) ingredients.push({ ...r, id: id(), origin: "scan", status: "new", pinned: false, used_at: null, created_at: new Date().toISOString() });
      return fresh.length;
    },
    refreshBestSlots: async () => 0,
    replyOutcomesDue: async (_u, limit) => replies.filter((r) => !r.check).slice(0, limit),
    async saveReplyOutcome(_u, outcomeId, check) {
      const row = replies.find((r) => r.outcome_id === outcomeId && !r.check);
      if (!row) return false;
      row.check = check;
      return true;
    },
  };
  const enqueue = (kind: QueuedRun["kind"], input: Record<string, unknown> = {}, credits?: number) => {
    const run: RunState = { id: id(), user_id: "u1", kind, input, attempt: 0, status: "queued", steps: [], error: null, output: null, ...(credits !== undefined ? { credits } : {}) };
    runs.push(run);
    return run;
  };
  return { store, posting, runs, items, opps, library, people, decided, rules, outreach, salesSettings, mentions, account, insights, niche, metrics, reviewPosts, reviews, ingredients, settings, zernio, replies, lessons, goals, results, enqueue, voice, videos, captions, variants, ratings, ratingRules };
}
