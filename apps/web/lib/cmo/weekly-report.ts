/**
 * The weekly report (wave 3 B8; redesign plan, "Emails"): on Mondays it replaces that day's morning email. It counts
 * people and conversations, not posts and views: found, replied, answered back, signed up over the last 7 days, where
 * the answers came from, the problem people raised most (the Library), and the posts that went out. A template, no
 * model call; every number is a count of the founder's own rows, so nothing in it is invented.
 *
 * `lib/notify/send.ts` emails it on Mondays; the counts follow `my_funnel` (SQL) so the email and Analytics agree.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { emailLayout, escapeHtml, item, link, paragraph, sectionTitle, stats, button, EMAIL } from "@/lib/notify/layout";
import { EMPTY_TODO, readTodo, todoIsNews, todoLines, type OutreachTodo } from "@/lib/outreach/todo";
import { WORK_META } from "./digest";
import { reviewLines, WeeklyReviewSchema, type ReviewLine } from "./weekly-review";
import { PLATFORM_LABEL, SALES_PLATFORMS, type SalesPlatform } from "./social/conversations";

export const WEEK_DAYS = 7;
/** Posts named in the email; the rest are counted. */
export const WEEKLY_POSTS = 3;

export type FunnelCounts = { found: number; replied: number; answeredBack: number; signedUp: number };
export type SourceCounts = FunnelCounts & { platform: SalesPlatform };

export type WeeklyInput = {
  appUrl: string;
  /** The founder's local date, already formatted ("Monday 23 Nov"). */
  dateLabel: string;
  total: FunnelCounts;
  bySource: SourceCounts[];
  /** The Library theme with the most conversations saved this week. */
  topTheme: { name: string; count: number } | null;
  /** The Sunday review as lines (`reviewLines`); missing when none ran. */
  review?: ReviewLine[];
  /** Posts published this week, newest first. */
  posts: { title: string; where: string }[];
  /** What waits in the Email agent: this report replaces Monday's morning email, which leads with it. */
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
  /** Nothing found, replied or posted this week: logged as skipped, not sent. */
  empty: boolean;
  summary: { found: number; replied: number; answeredBack: number; signedUp: number; posts: number };
};

type PersonRow = { platform: string | null; created_at: string; replied_at: string | null; status_at: string | null; person_status: string | null };

const ANSWERED = new Set(["answered_back", "talking", "signed_up", "customer"]);
const SIGNED = new Set(["signed_up", "customer"]);

/** The funnel of `my_funnel`, from the founder's opportunities: what happened since `since`, per source and in all. */
export function countFunnel(rows: PersonRow[], since: Date): { total: FunnelCounts; bySource: SourceCounts[] } {
  const after = (iso: string | null) => iso !== null && Date.parse(iso) > since.getTime();
  const empty = (): FunnelCounts => ({ found: 0, replied: 0, answeredBack: 0, signedUp: 0 });
  const total = empty();
  const per = new Map<SalesPlatform, FunnelCounts>();
  for (const row of rows) {
    const platform = (SALES_PLATFORMS as readonly string[]).includes(row.platform ?? "") ? (row.platform as SalesPlatform) : "reddit";
    const c = per.get(platform) ?? empty();
    const add = (key: keyof FunnelCounts, yes: boolean) => {
      if (!yes) return;
      c[key] += 1;
      total[key] += 1;
    };
    add("found", after(row.created_at));
    add("replied", after(row.replied_at));
    add("answeredBack", after(row.status_at) && ANSWERED.has(row.person_status ?? ""));
    add("signedUp", after(row.status_at) && SIGNED.has(row.person_status ?? ""));
    per.set(platform, c);
  }
  const bySource = SALES_PLATFORMS.flatMap((platform) => {
    const c = per.get(platform);
    return c && (c.found || c.replied || c.answeredBack || c.signedUp) ? [{ platform, ...c }] : [];
  });
  return { total, bySource };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One plain line on where the week's answers came from; null when there is nothing to say yet. */
export function whatWorked(bySource: SourceCounts[]): string | null {
  const best = [...bySource].sort((a, b) => b.answeredBack - a.answeredBack || b.replied - a.replied)[0];
  if (!best) return null;
  const where = PLATFORM_LABEL[best.platform];
  if (best.answeredBack > 0) return `Your replies on ${where} got the most answers: ${plural(best.answeredBack, "person", "people")} answered back.`;
  if (best.replied > 0) return `You replied most on ${where}. Nobody has answered back yet.`;
  return `Most of the people found were on ${where}. You have not replied to them yet.`;
}

export function buildWeekly(input: WeeklyInput): Weekly {
  const base = input.appUrl.replace(/\/$/, "");
  const { total } = input;
  const todo = input.outreach ?? EMPTY_TODO;
  const work = todoLines(todo);
  const empty = !todoIsNews(todo) && total.found === 0 && total.replied === 0 && total.answeredBack === 0 && total.signedUp === 0 && input.posts.length === 0;
  const subject = (
    total.found || total.replied
      ? `Your week: ${plural(total.found, "person", "people")} found, ${total.replied} replied, ${total.answeredBack} answered back`
      : input.posts.length
        ? `Your week: ${plural(input.posts.length, "post", "posts")} went out`
        : todoIsNews(todo)
          ? work[0]!.title
          : "Your week"
  ).slice(0, 150);
  const worked = whatWorked(input.bySource);
  const theme = input.topTheme ? `People talked most about ${input.topTheme.name.toLowerCase()} (${plural(input.topTheme.count, "conversation", "conversations")}).` : null;
  const review = input.review ?? [];
  const reviewed = review.map((l) => `${l.label}: ${l.text}`);
  const preview = (worked ?? theme ?? reviewed[0] ?? subject).slice(0, 160);
  // Conversations come from the Email agent now, and many founders have none: no row of zeros for them.
  const people = total.found + total.replied + total.answeredBack + total.signedUp > 0;
  const posts = input.posts.slice(0, WEEKLY_POSTS);
  const more = input.posts.length - posts.length;

  const rows: [string, number][] = [
    ["Found", total.found],
    ["You replied", total.replied],
    ["Answered back", total.answeredBack],
    ["Signed up", total.signedUp],
  ];
  const settingsUrl = `${base}/app/settings#notifications`;
  const stopUrl = input.unsubscribeUrl ?? settingsUrl;
  const footer = [
    "Every number here counts your own conversations and posts from the last 7 days.",
    // A founder who chose Monday emails only gets this report as that email: no morning email to promise them.
    input.schedule.startsWith("every Monday")
      ? "You chose one email a week, so this report is the only one, every Monday."
      : `This report replaces your Monday morning email. You get the morning email ${input.schedule}.`,
  ];

  const text = [
    preview,
    "",
    ...(work.length ? ["YOUR EMAILS", ...work.flatMap((l) => [`- ${l.title}`, `  ${base}${l.href}`]), ""] : []),
    ...(reviewed.length ? ["YOUR POSTS", ...reviewed.map((l) => `- ${l}`)] : []),
    ...(people ? [...(reviewed.length ? [""] : []), "THIS WEEK", ...rows.map(([label, n]) => `- ${label}: ${n}`)] : []),
    ...(worked ? ["", "WHAT WORKED", worked] : []),
    ...(theme ? ["", "WHAT PEOPLE SAID MOST", theme, `${base}/app/library`] : []),
    ...(posts.length ? ["", "POSTS THAT WENT OUT", ...posts.map((p) => `- ${p.where}: ${p.title}`), ...(more > 0 ? [`and ${more} more`] : [])] : []),
    "",
    `Open Ferreto: ${base}/app`,
    "--",
    ...footer,
    `Change when it comes: ${settingsUrl}`,
    `Stop these emails: ${stopUrl}`,
  ].join("\n");

  const html = emailLayout({
    preview,
    eyebrow: "Weekly report",
    title: subject,
    subtitle: input.dateLabel,
    body: [
      work.length
        ? sectionTitle("Your emails") + work.map((l, i) => item({ first: i === 0, meta: WORK_META[l.id], title: l.title, href: `${base}${l.href}`, note: l.detail })).join("")
        : "",
      reviewed.length ? sectionTitle("Your posts") + review.map((l) => paragraph(`<b>${escapeHtml(l.label)}</b> ${escapeHtml(l.text)}`, { margin: "0 0 6px" })).join("") : "",
      people ? sectionTitle("This week") + stats(rows) : "",
      worked ? sectionTitle("What worked") + paragraph(escapeHtml(worked), { margin: "0" }) : "",
      theme ? sectionTitle("What people said most") + paragraph(link(`${base}/app/library`, theme, EMAIL.ink), { margin: "0" }) : "",
      posts.length
        ? sectionTitle("Posts that went out") +
          posts.map((p, i) => item({ first: i === 0, meta: p.where, title: p.title, href: `${base}/app` })).join("") +
          (more > 0 ? paragraph(`and ${more} more`, { muted: true, margin: "4px 0 0" }) : "")
        : "",
      button(`${base}/app`, "Open Ferreto"),
    ].join(""),
    footer,
    links: [
      { href: settingsUrl, label: "Change when it comes" },
      { href: stopUrl, label: "Stop these emails" },
    ],
  });
  return {
    subject,
    preview,
    text,
    html,
    empty,
    summary: { found: total.found, replied: total.replied, answeredBack: total.answeredBack, signedUp: total.signedUp, posts: input.posts.length },
  };
}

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
  const [people, entries, posts, reviews, outreach] = await Promise.all([
    db.from("opportunities").select("platform, created_at, replied_at, status_at, person_status").eq("user_id", userId)
      .or(`created_at.gt.${iso},replied_at.gt.${iso},status_at.gt.${iso}`).limit(2000),
    db.from("library_entries").select("theme_id").eq("user_id", userId).gt("created_at", iso).limit(2000),
    db.from("content_items").select("idea, platform, final_text, published_at").eq("user_id", userId).eq("department", "post")
      .eq("status", "published").gt("published_at", iso).order("published_at", { ascending: false }).limit(20),
    db.from("weekly_reviews").select("body").eq("user_id", userId).gte("week", reviewedSince).order("week", { ascending: false }).limit(1),
    db.rpc("outreach_todo_for", { p_user: userId, p_since: iso }),
  ]);
  if (outreach.error) console.warn("[weekly] outreach not read", outreach.error.message);
  const review = WeeklyReviewSchema.safeParse((check(reviews, "review") as { body: unknown }[])[0]?.body);
  const { total, bySource } = countFunnel(check(people, "opportunities") as PersonRow[], since);
  const counts = new Map<string, number>();
  for (const e of check(entries, "library") as { theme_id: string | null }[]) if (e.theme_id) counts.set(e.theme_id, (counts.get(e.theme_id) ?? 0) + 1);
  const [topId, topCount] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  let topTheme: WeeklyInput["topTheme"] = null;
  if (topId) {
    const t = await db.from("library_themes").select("name").eq("user_id", userId).eq("id", topId).maybeSingle<{ name: string }>();
    if (t.error) throw new Error(`weekly themes: ${t.error.message}`);
    if (t.data?.name) topTheme = { name: t.data.name.slice(0, 80), count: topCount };
  }
  return {
    appUrl: opts.appUrl,
    dateLabel: opts.dateLabel,
    total,
    bySource,
    topTheme,
    ...(review.success ? { review: reviewLines(review.data) } : {}),
    posts: (check(posts, "posts") as { idea: string; platform: string; final_text: string | null }[]).map((p) => ({
      title: (p.final_text ?? p.idea).replace(/\s+/g, " ").trim().slice(0, 120),
      where: p.platform.toUpperCase() === "X" ? "X" : p.platform,
    })),
    outreach: readTodo(outreach.data),
    schedule: opts.schedule ?? "every weekday",
    ...(opts.unsubscribeUrl ? { unsubscribeUrl: opts.unsubscribeUrl } : {}),
  };
}
