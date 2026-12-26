import "server-only";

import type { SupabaseClient } from "@/lib/api/handler";
import { agentChatProvider } from "@/lib/agent/model";

import { DEMO_CHAT_TITLE, demoAllowed, demoCalendar, demoChat, demoInbox, demoLinks, demoLog, demoMetrics, demoSeo } from "./demo";
import { llmReady } from "./jobs/llm";
import { dayStart } from "@/lib/time-zone";

import { founderDay, founderToday } from "./founder-today";
import { mondayOf } from "./jobs/summarize-memory";
import { isoDay, type CmoJobKind, type CompetitorInsight, type ItemRow, type ScorePart, type Step } from "./jobs/types";
import { socialReaderReady } from "./social/reddit";
import { agentFlags } from "./agent-flags";
import { activeOnly, connectedOnly, dayTargets, planOrDefault } from "./posting-plan";
import { backlogRoom } from "./schedule";
import { loadCmoState } from "./state";
import { suggestFixes } from "./suggest";
import { AGENTS, type CalendarItem, type GoalView, type InboxCard, type InsightView, type Metrics, type JobId, type LogEntry, type PostCard, type SalesCard, type Workspace } from "./workspace";

type CmoRunRow = {
  id: string;
  /**
   * `write_slides`: a run from before F2 (2026-11-13) still lists in Activity. `sales_scan` and `sales_reply_drafts`
   * too, since 2026-12-18: the kinds are gone but the rows are not, and a founder's Activity still shows them.
   */
  kind: "onboard" | CmoJobKind | "write_slides" | "sales_scan" | "sales_reply_drafts";
  status: LogEntry["status"];
  input: { site?: string; idea?: string; source?: string };
  error: string | null;
  steps: Step[] | null;
  output: Record<string, unknown> | null;
  created_at: string;
};

const JOB_OF: Record<CmoRunRow["kind"], JobId> = { onboard: "W0", plan_week: "W1", post_draft: "W2", sales_scan: "W4", pull_metrics: "W6", competitor_research: "W7", summarize_memory: "W8", review_week: "W9", refresh_ingredients: "W7", write_caption: "W5", write_slides: "W5", publish_post: "W3", distill_ratings: "W8", repurpose_post: "W2", sales_reply_drafts: "W4", compose_check: "W2", reddit_draft: "W2", reddit_scan: "W4", outreach_zones: "W4", outreach_draft: "W4", outreach_reply: "W4" };

type OpportunityRow = {
  id: string;
  url: string;
  community: string;
  title: string;
  author: string;
  snippet: string;
  posted_at: string | null;
  comments: number;
  score: number;
  score_parts: ScorePart[] | null;
  reply: string;
  priority: SalesCard["priority"];
  created_at: string;
};

/** Lượt chạy thật → dòng Activity. W0 cũ chưa có `steps` thì dựng hai bước từ trạng thái. */
function runToLog(run: CmoRunRow): LogEntry {
  const steps: LogEntry["steps"] = run.steps?.length
    ? run.steps.map((s) => ({ tool: s.tool, label: s.label, status: s.status }))
    : run.kind === "onboard"
      ? [
          { tool: "fetch_site", label: "Read your website", status: run.status === "failed" ? "failed" : "done" },
          { tool: "write_doc", label: "Wrote 4 documents", status: run.status === "done" ? "done" : run.status === "running" ? "running" : "skipped" },
        ]
      : [];
  const detail = run.status === "failed" ? run.error : run.status === "queued" ? "Waiting to start" : (run.input.site ?? (run.input.source === "schedule" ? "Scheduled" : null));
  // A run of a kind removed since (video briefs, niche research, photo captions) keeps a badge.
  return { id: run.id, job: JOB_OF[run.kind] ?? "W5", title: run.kind, status: run.status, startedAt: run.created_at, detail, steps };
}

function toPostCard(item: ItemRow): PostCard {
  const body = item.body as { text?: string; alternates?: string[]; rationale?: string };
  return {
    id: item.id,
    priority: item.priority,
    department: "post",
    platform: "x",
    title: item.status === "approved" ? "Ready to post on X" : "New X post ready",
    text: body.text ?? "",
    alternates: Array.isArray(body.alternates) ? body.alternates : [],
    rationale: body.rationale ?? item.reason,
    scheduledFor: null,
    createdAt: item.created_at,
    state: item.status === "approved" ? "approved" : "review",
    finalText: item.final_text,
  };
}

function toSalesCard(row: OpportunityRow): SalesCard {
  return {
    id: row.id,
    priority: row.priority,
    department: "sales",
    platform: "reddit",
    title: "Conversation worth joining",
    thread: { title: row.title, community: row.community, url: row.url, author: row.author, postedAt: row.posted_at, snippet: row.snippet, comments: row.comments },
    score: row.score,
    parts: Array.isArray(row.score_parts) ? row.score_parts : [],
    reply: row.reply,
    createdAt: row.created_at,
  };
}

function toCalendar(item: ItemRow): CalendarItem {
  return {
    id: item.id,
    day: `${item.day}T09:00:00Z`,
    department: item.department,
    platform: item.platform,
    idea: item.idea,
    reason: item.reason,
    editable: item.status === "planned",
    ...(item.department === "video" && item.status === "planned" ? { editorHref: "/app/editor?panel=upload" } : {}),
  };
}

/** The posts a day the schedule really writes, as the cron counts them: connected, active agents only. */
async function postsPerDay(supabase: SupabaseClient): Promise<number> {
  const [profile, accounts] = await Promise.all([
    supabase.from("profiles").select("posting_plan, agents_paused, agents_own_posts").limit(1).maybeSingle<{ posting_plan: unknown; agents_paused: unknown; agents_own_posts: unknown }>(),
    supabase.from("social_accounts").select("platform").eq("status", "connected"),
  ]);
  const live = ((accounts.data ?? []) as { platform: string }[]).map((a) => a.platform);
  const flags = agentFlags(profile.data);
  return dayTargets(activeOnly(connectedOnly(planOrDefault(profile.data?.posting_plan, live), live), flags.paused), flags.ownPosts).length;
}

/** Dòng trạng thái thanh trên: nói thật việc đang ở đâu. */
function statusLine(runs: CmoRunRow[], awaiting: number, postsWaiting = 0, perDay = 0): Workspace["status"] {
  const active = runs.find((r) => r.status === "running" || r.status === "queued");
  if (active) {
    const what = { plan_week: "planning your week", post_draft: "drafting a post for X", sales_scan: "scanning Reddit for conversations", onboard: "building your plan", competitor_research: "studying your competitors on X", pull_metrics: "reading the numbers on your posts", summarize_memory: "writing this week's lessons", review_week: "reviewing your week", refresh_ingredients: "finding new ideas for your pillars", write_video_brief: "writing a video brief", write_caption: "writing captions for your video", write_slides: "writing slide text", publish_post: "posting what you approved", niche_video_research: "studying short videos in your niche", distill_ratings: "learning from your ratings", repurpose_post: "rewriting a post for one platform", reddit_draft: "writing a post for a Reddit community", reddit_scan: "reading Reddit communities and their rules", photo_caption: "writing the caption of your photos", sales_reply_drafts: "writing replies for your Sales cards", compose_check: "checking the post you wrote", outreach_zones: "reading your website for who buys from you", outreach_draft: "writing first emails", outreach_reply: "drafting an answer to someone who wrote back" }[active.kind];
    return { text: `Ferreto is ${what}. Follow along in Activity.`, tone: "running" };
  }
  const latest = runs[0];
  if (latest?.status === "failed") return { text: `Last task failed: ${latest.error ?? "unknown error"}`, tone: "error" };
  // The backlog guard (decision 6, 2026-11-27): the schedule drafts nothing new until these are reviewed.
  if (backlogRoom(postsWaiting, perDay) === 0) return { text: `${postsWaiting} drafts are waiting for you. Review them to get new ones.`, tone: "ok" };
  if (awaiting) return { text: `${awaiting} ${awaiting === 1 ? "item is" : "items are"} waiting for you in Approvals.`, tone: "ok" };
  return { text: "Your documents are ready. Ask Ferreto, or plan the week.", tone: "ok" };
}

/**
 * Dữ liệu màn AI CMO. Thật: document, lịch, bài chờ duyệt, lượt chạy, chat.
 * Phần chưa có backend (số liệu, SEO, video) trống — hoặc lấy mẫu khi
 * `OPENCMO_CMO_DEMO=1` ngoài production, và chỉ khi phần thật cũng còn trống.
 */
export async function loadWorkspace(supabase: SupabaseClient): Promise<Workspace> {
  const today = await founderToday(supabase);
  const from = new Date(`${today}T00:00:00Z`);
  const [state, { data: runRows }, { data: itemRows }, { data: oppRows }] = await Promise.all([
    loadCmoState(supabase),
    supabase.from("cmo_runs").select("id, kind, status, input, error, steps, output, created_at").order("created_at", { ascending: false }).limit(20),
    supabase
      .from("content_items")
      .select("id, run_id, department, platform, day, idea, reason, status, priority, body, final_text, external_url, decided_at, published_at, created_at")
      .or(`status.in.(in_review,approved),and(status.eq.planned,day.gte.${today},day.lte.${isoDay(13, from)})`)
      .order("day")
      .limit(100),
    supabase
      .from("opportunities")
      .select("id, url, community, title, author, snippet, posted_at, comments, score, score_parts, reply, priority, created_at")
      .eq("status", "in_review")
      // A thread skipped by its community's rules has no reply: it is on the Sales screen, never a conversation to join.
      .not("reply", "is", null)
      .order("score", { ascending: false })
      .limit(30),
  ]);
  const [realMetrics, insight, goals] = await Promise.all([loadMetrics(supabase), loadInsight(supabase), loadGoals(supabase)]);
  const perDay = await postsPerDay(supabase);
  const demo = demoAllowed();
  const runs = (runRows ?? []) as CmoRunRow[];
  const items = (itemRows ?? []) as ItemRow[];

  const documents: Workspace["documents"] = {};
  for (const [kind, row] of Object.entries(state.documents)) {
    if (row) documents[kind as keyof typeof documents] = { body: row.body, createdBy: row.created_by, version: row.version };
  }
  const productName = typeof documents.product?.body.name === "string" ? documents.product.body.name : "";
  const product = productName || "Acme";
  const site = state.site ?? state.lastRun?.input?.site ?? "";
  const category = typeof documents.product?.body.category === "string" && documents.product.body.category ? documents.product.body.category : null;

  const realInbox: InboxCard[] = [
    ...items.filter((i) => i.department === "post" && (i.status === "in_review" || i.status === "approved")).map(toPostCard),
    ...((oppRows ?? []) as OpportunityRow[]).map(toSalesCard),
  ];
  // Lịch 7 ngày: mục còn `planned` (sửa được) và mục đã thành bài trong tuần (chỉ xem).
  const realCalendar = items.filter((i) => i.day >= today && i.day <= isoDay(6, from)).map(toCalendar);
  const realLog = runs.map(runToLog);

  // Mẫu chỉ lấp phần trống: có dữ liệu thật thì không trộn mẫu vào.
  const inbox = realInbox.length || !demo ? realInbox : demoInbox(product);
  const calendar = realCalendar.length || !demo ? realCalendar : demoCalendar();
  const log = realLog.length > 1 || !demo ? realLog : [...demoLog(), ...realLog];
  const chatLive = agentChatProvider("cmo") !== null;
  const awaiting = realInbox.filter((c) => !(c.department === "post" && c.state === "approved")).length;

  return {
    demo,
    site,
    project: { name: productName || site || "Your product", category: category ?? (demo ? "SaaS" : null) },
    status: statusLine(runs, awaiting, items.filter((i) => i.department === "post" && i.status === "in_review").length, perDay),
    suggestions: suggestFixes(documents),
    documents,
    agents: AGENTS.map((agent) => ({
      ...agent,
      ready: inbox.filter((card) => card.department === agent.department && !(card.department === "post" && card.state === "approved")).length,
      // Reddit Agent chạy theo lịch chỉ khi lịch có mục Reddit; nút Run now luôn có khi đọc được Reddit.
      nextRun: agent.department === "post" ? nextMorning() : demo ? nextMorning() : null,
      runnable: agent.department === "post" && llmReady("x_writer"),
    })),
    inbox,
    goals,
    calendar,
    metrics: realMetrics ?? (demo ? demoMetrics() : null),
    insight,
    seo: demo ? demoSeo() : null,
    links: demo ? demoLinks(site) : null,
    log,
    chat: chatLive ? [] : demo ? demoChat(product) : [],
    chatTitle: chatLive ? null : demo ? DEMO_CHAT_TITLE : null,
    live: { inbox: true, calendar: true, chat: chatLive, metrics: realMetrics !== null, seo: false, links: false },
  };
}

/** Reached so far since `since` for one goal metric, read under RLS (the founder's own rows). */
async function progressOf(supabase: SupabaseClient, metric: GoalView["metric"], since: string): Promise<number> {
  if (metric === "views") {
    const { data } = await supabase.from("post_metrics").select("item_id, platform, views, impressions").gte("measured_at", since).limit(1000);
    const best = new Map<string, number>();
    // Per post and channel, as the weekly review counts it (`weekResults`).
    for (const row of (data ?? []) as { item_id: string; platform: string | null; views: number | null; impressions: number | null }[]) {
      const key = `${row.item_id}:${row.platform ?? ""}`;
      best.set(key, Math.max(best.get(key) ?? 0, Number(row.views), Number(row.impressions)));
    }
    return [...best.values()].reduce((a, b) => a + b, 0);
  }
  const table = { posts: "content_items", replies: "opportunities" }[metric];
  const statuses = { posts: ["approved", "published"], replies: ["replied"] }[metric];
  let query = supabase.from(table).select("id", { count: "exact", head: true }).in("status", statuses).gte("decided_at", since);
  if (metric === "posts") query = query.eq("department", "post");
  const { count } = await query;
  return count ?? 0;
}

/** This week's and next week's goals (P2). Progress is live for this week's approved goal. */
async function loadGoals(supabase: SupabaseClient): Promise<GoalView[]> {
  const { today, timezone } = await founderDay(supabase);
  const week = mondayOf(today);
  // As the Sunday review counts it (`review-week.ts`).
  const since = dayStart(week, timezone).toISOString();
  const next = isoDay(7, new Date(`${week}T00:00:00Z`));
  const { data } = await supabase
    .from("cmo_goals")
    .select("id, week, goal, metric, target, status")
    .in("week", [week, next])
    .in("status", ["proposed", "approved"])
    .order("week");
  const rows = (data ?? []) as Omit<GoalView, "progress">[];
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      progress: row.status === "approved" && row.week === week ? await progressOf(supabase, row.metric, since) : null,
    })),
  );
}

/**
 * Số thật của bài đã đăng (W6-lite, `post_metrics`): lượt đo MỚI NHẤT của mỗi bài trong 14 ngày.
 * Null khi chưa có lượt đo nào — cột Results nói "No numbers yet" thay vì số mẫu.
 */
async function loadMetrics(supabase: SupabaseClient): Promise<Metrics | null> {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data } = await supabase
    .from("post_metrics")
    .select("item_id, views, likes, replies, reposts, measured_at, content_items(final_text, body, published_at)")
    .gte("measured_at", since)
    .order("measured_at", { ascending: false })
    .limit(500);
  // A count may be null (not reported); Number(null) is 0, which is what these sums want.
  type Row = { item_id: string; views: number | null; likes: number | null; replies: number | null; reposts: number | null; content_items: { final_text: string | null; body: Record<string, unknown>; published_at: string | null } | null };
  const latest = new Map<string, Row>();
  for (const row of (data ?? []) as unknown as Row[]) if (!latest.has(row.item_id)) latest.set(row.item_id, row);
  const rows = [...latest.values()];
  if (!rows.length) return null;
  const sum = (key: "views" | "likes" | "replies" | "reposts") => rows.reduce((total, row) => total + Number(row[key]), 0);
  // Lượt xem theo NGÀY ĐĂNG, 14 ngày (cũ → mới): một bài = một chấm vào ngày nó lên.
  const days = Array.from({ length: 14 }, (_, i) => isoDay(i - 13));
  const views = days.map((day) => rows.filter((row) => (row.content_items?.published_at ?? "").slice(0, 10) === day).reduce((t, row) => t + Number(row.views), 0));
  const best = [...rows].sort((a, b) => Number(b.likes) + Number(b.replies) + Number(b.reposts) - (Number(a.likes) + Number(a.replies) + Number(a.reposts)))[0]!;
  const text = best.content_items?.final_text ?? String(best.content_items?.body?.text ?? "");
  return {
    windowDays: 14,
    tiles: [
      { label: "Posts measured", value: rows.length, change: null, hint: "Published on X, last 14 days" },
      { label: "Views", value: sum("views"), change: null, hint: "Public view count on X" },
      { label: "Likes", value: sum("likes"), change: null, hint: "On your posts" },
      { label: "Replies", value: sum("replies"), change: null, hint: "Conversations started" },
    ],
    views,
    top: text ? { title: text.split("\n")[0]!.slice(0, 140), platform: "X", views: Number(best.views) } : null,
  };
}

/** Bản "what works now" mới nhất của W7, quá 21 ngày thì thôi hiện (cùng ngưỡng với prompt). */
async function loadInsight(supabase: SupabaseClient): Promise<InsightView | null> {
  const { data } = await supabase.from("cmo_insights").select("body, created_at").eq("kind", "competitors").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const row = data as { body: CompetitorInsight; created_at: string } | null;
  if (!row || Date.now() - new Date(row.created_at).getTime() > 21 * 86_400_000) return null;
  return {
    measuredAt: row.created_at,
    hooks: (row.body.hooks ?? []).slice(0, 5).map((h) => ({ pattern: h.pattern, example: h.example, url: h.url, lift: h.lift })),
    ideas: (row.body.ideas ?? []).slice(0, 3).map((i) => i.idea),
  };
}

/** Mục Reddit gần nhất trên lịch → lượt cron của ngày đó (lịch mẫu không tính). */
function nextSalesRun(calendar: CalendarItem[]): string | null {
  const next = calendar.filter((c) => c.department === "sales" && c.editable).map((c) => c.day.slice(0, 10)).sort()[0];
  if (!next) return null;
  const run = new Date(`${next}T00:05:00Z`);
  return run.getTime() > Date.now() ? run.toISOString() : nextMorning();
}

/** Lượt cron kế tiếp: 00:05 UTC ngày mai (7:05 giờ Việt Nam). */
function nextMorning(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5)).toISOString();
}
