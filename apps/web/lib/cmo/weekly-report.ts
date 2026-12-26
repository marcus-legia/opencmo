/**
 * The weekly report (wave 3 B8; gone over 2026-12-26): on Mondays it replaces that day's morning email. What the Email
 * agent's week came to (first emails sent, people who wrote back, customers won and what the founder said they are
 * worth), then what waits today, then the posts. A template, no model call; every number is a count of the founder's own
 * rows, so nothing in it is invented.
 *
 * `lib/notify/send.ts` emails it on Mondays; the Email agent's counts come from `outreach_week_for` (SQL).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { EMAIL, button, emailLayout, escapeHtml, item, paragraph, sectionTitle, stats } from "@/lib/notify/layout";
import { moneyList, readMoney, type Money } from "@/lib/outreach/numbers";
import { EMPTY_TODO, readTodo, todoIsNews, todoLines, type OutreachTodo } from "@/lib/outreach/todo";

import { emailWork, platformName } from "./digest";
import { reviewLines, WeeklyReviewSchema, type ReviewLine } from "./weekly-review";

export const WEEK_DAYS = 7;
/** Posts named in the email; the rest are counted. */
export const WEEKLY_POSTS = 3;

/** The Email agent's week. `earned`: one sum per currency, only amounts the founder typed. */
export type WeekCounts = { sent: number; replied: number; won: number; earned: Money[] };

export type WeeklyInput = {
  appUrl: string;
  /** The founder's local date, already formatted ("Monday 23 Nov"). */
  dateLabel: string;
  week: WeekCounts;
  /** The Sunday review as lines (`reviewLines`); missing when none ran. */
  review?: ReviewLine[];
  /** Posts published this week, newest first. */
  posts: { title: string; where: string }[];
  /** What waits in the Email agent: this report replaces Monday's morning email. */
  outreach?: OutreachTodo;
  /** "every weekday at 08:00" (`digestScheduleLabel`). */
  schedule: string;
  unsubscribeUrl?: string;
};

export type Weekly = {
  subject: string;
  preview: string;
  text: string;
  html: string;
  /** Nothing sent, answered, won or posted this week: logged as skipped, not sent. */
  empty: boolean;
  summary: { sent: number; replied: number; won: number; posts: number };
};

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** `outreach_week_for`'s jsonb, made safe to use: anything missing is zero. */
export function readWeek(raw: unknown): WeekCounts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    sent: count(r.sent),
    replied: count(r.replied),
    won: count(r.won),
    earned: (Array.isArray(r.earned) ? r.earned : []).flatMap((e: { cents?: unknown; currency?: unknown } | null) => readMoney(e?.cents, e?.currency) ?? []),
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function buildWeekly(input: WeeklyInput): Weekly {
  const base = input.appUrl.replace(/\/$/, "");
  const { week } = input;
  const todo = input.outreach ?? EMPTY_TODO;
  // A founder who only posts gets no row of zeros.
  const outreach = week.sent + week.replied + week.won > 0;
  const empty = !todoIsNews(todo) && !outreach && input.posts.length === 0;
  const happened = [
    ...(week.won ? [`${plural(week.won, "customer", "customers")} won`] : []),
    ...(week.replied ? [`${plural(week.replied, "person", "people")} wrote back`] : []),
    ...(week.sent ? [`${plural(week.sent, "first email", "first emails")} sent`] : []),
    ...(input.posts.length ? [`${plural(input.posts.length, "post", "posts")} out`] : []),
  ];
  const subject = (happened.length ? `Your week: ${happened.slice(0, 2).join(", ")}` : todoIsNews(todo) ? todoLines(todo)[0]!.title : "Your week").slice(0, 150);
  const title = happened.length ? "Your week" : subject;
  const work = emailWork(todo, base, title);
  const earned = week.earned.length ? `The customers you won this week are worth ${moneyList(week.earned)}, by the amounts you entered.` : null;
  const review = input.review ?? [];
  const reviewed = review.map((l) => `${l.label}: ${l.text}`);
  const preview = (earned ?? happened.slice(2).join(", ") ?? "").slice(0, 160) || (reviewed[0] ?? input.dateLabel).slice(0, 160);
  const posts = input.posts.slice(0, WEEKLY_POSTS);
  const more = input.posts.length - posts.length;

  const rows: [string, number][] = [
    ["First emails", week.sent],
    ["Wrote back", week.replied],
    ["Customers won", week.won],
  ];
  const settingsUrl = `${base}/app/settings#notifications`;
  const stopUrl = input.unsubscribeUrl ?? settingsUrl;
  const footer = [
    "The numbers cover the last 7 days.",
    // A founder who chose Monday emails only gets this report as that email: no morning email to promise them.
    input.schedule.startsWith("every Monday")
      ? "You chose one email a week, so this report is the only one, every Monday."
      : `This report replaces your Monday morning email. You get the morning email ${input.schedule}.`,
  ];

  const text = [
    preview,
    "",
    ...(outreach ? ["THIS WEEK", ...rows.map(([label, n]) => `- ${label}: ${n}`), ...(earned ? [earned] : []), ""] : []),
    ...work.text,
    ...(reviewed.length ? ["YOUR POSTS", ...reviewed.map((l) => `- ${l}`), ""] : []),
    ...(posts.length ? ["POSTS THAT WENT OUT", ...posts.map((p) => `- ${p.where}: ${p.title}`), ...(more > 0 ? [`and ${more} more`] : []), ""] : []),
    `Open Ferreto: ${base}/app`,
    "--",
    ...footer,
    `Change when it comes: ${settingsUrl}`,
    `Stop these emails: ${stopUrl}`,
    `Questions: ${SUPPORT}`,
  ].join("\n");

  const html = emailLayout({
    preview,
    title,
    date: input.dateLabel,
    body: [
      outreach ? stats(rows) : "",
      earned ? paragraph(escapeHtml(earned), { margin: "14px 0 0" }) : "",
      work.button && outreach && todo.replies ? sectionTitle("Waiting for your answer") : "",
      work.html,
      reviewed.length ? sectionTitle("How your posts did") + review.map((l) => paragraph(`<b>${escapeHtml(l.label)}</b> ${escapeHtml(l.text)}`, { margin: "0 0 6px" })).join("") : "",
      posts.length
        ? sectionTitle("Posts that went out") +
          posts.map((p, i) => item({ first: i === 0, title: p.title, href: `${base}/app`, note: p.where })).join("") +
          (more > 0 ? paragraph(`and ${more} more`, { muted: true, margin: "4px 0 0" }) : "")
        : "",
      work.button ? "" : button(`${base}/app`, "Open Ferreto", { color: EMAIL.blue }),
    ].join(""),
    footer,
    links: [
      { href: settingsUrl, label: "Change when it comes" },
      { href: stopUrl, label: "Stop these emails" },
      { href: `mailto:${SUPPORT}`, label: SUPPORT },
    ],
  });
  return { subject, preview, text, html, empty, summary: { sent: week.sent, replied: week.replied, won: week.won, posts: input.posts.length } };
}

// The same address `lib/notify/email.ts` sends from; kept here so this module stays importable by pure checks.
const SUPPORT = "support@ferreto.io";

function check<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`weekly ${what}: ${r.error.message}`);
  return (r.data ?? ([] as unknown)) as T;
}

/** Reads one founder's week with the service role; every query names the user (RLS does not narrow it). */
export async function loadWeeklyInput(
  db: SupabaseClient,
  userId: string,
  opts: { appUrl: string; dateLabel: string; now?: Date; schedule?: string; unsubscribeUrl?: string },
): Promise<WeeklyInput> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - WEEK_DAYS * 86_400_000);
  const iso = since.toISOString();
  // A day more than the week: Monday evening in the Americas is already Tuesday in UTC, a day past the review's Monday.
  const reviewedSince = new Date(since.getTime() - 86_400_000).toISOString().slice(0, 10);
  const [week, posts, reviews, outreach] = await Promise.all([
    db.rpc("outreach_week_for", { p_user: userId, p_since: iso }),
    db.from("content_items").select("idea, platform, final_text, published_at").eq("user_id", userId).eq("department", "post")
      .eq("status", "published").gt("published_at", iso).order("published_at", { ascending: false }).limit(20),
    db.from("weekly_reviews").select("body").eq("user_id", userId).gte("week", reviewedSince).order("week", { ascending: false }).limit(1),
    db.rpc("outreach_todo_for", { p_user: userId, p_since: iso }),
  ]);
  if (outreach.error) console.warn("[weekly] outreach not read", outreach.error.message);
  const review = WeeklyReviewSchema.safeParse((check(reviews, "review") as { body: unknown }[])[0]?.body);
  return {
    appUrl: opts.appUrl,
    dateLabel: opts.dateLabel,
    week: readWeek(check(week, "outreach")),
    ...(review.success ? { review: reviewLines(review.data) } : {}),
    posts: (check(posts, "posts") as { idea: string; platform: string; final_text: string | null }[]).map((p) => ({
      title: (p.final_text ?? p.idea).replace(/\s+/g, " ").trim().slice(0, 120),
      where: platformName(p.platform) ?? p.platform,
    })),
    outreach: readTodo(outreach.data),
    schedule: opts.schedule ?? "every weekday",
    ...(opts.unsubscribeUrl ? { unsubscribeUrl: opts.unsubscribeUrl } : {}),
  };
}
