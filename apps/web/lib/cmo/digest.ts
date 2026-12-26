/**
 * The morning email (gone over 2026-12-26): what the Email agent has for the founder first, then the posts that wait.
 * People asking on Reddit and answers to the founder's comments left it with the sales scan (2026-12-18). A template,
 * no model call. Links only open things behind login (mail scanners open links), so nothing in it decides.
 *
 * `lib/notify/send.ts` emails it. The Dashboard reads `waiting`, `wentOut` and `stuck` from the same loader; the email
 * itself does not show what went out or what is stuck (the founder acts on people, not on our job log).
 */

import { EMAIL, button, emailLayout, escapeHtml, item, link, paragraph, replyPanel, sectionTitle } from "@/lib/notify/layout";

import { EMPTY_TODO, readTodo, todoIsNews, todoLines, whoIs, type OutreachTodo, type TodoLine } from "@/lib/outreach/todo";

import { zoneOrUtc } from "./match";
import type { SupabaseClient } from "@supabase/supabase-js";

/** People who wrote back shown with their words; the rest are counted. */
export const DIGEST_REPLIES = 3;
/** Posts named in the email; the rest are counted. */
export const DIGEST_POSTS = 3;
/** The Sales screen's line between Strong and Good match (`components/today/AgentSales.tsx`). */
export { STRONG_MATCH } from "./match";

/** A post that waits: its first words and where it goes. */
export type DigestPost = { id: string; title: string; platform: string | null };

export type DigestPosts = {
  /** Post and schedule cards that wait. */
  waiting: number;
  /** The card the line links to: the one with the nearest deadline. */
  firstId: string | null;
  /** The nearest time something happens to a waiting post (ISO): it expires, or autopilot posts it. */
  nextAt: string | null;
  /** That time is autopilot's: the post goes out on its own unless edited or skipped. */
  autopilot: boolean;
  /** Where the autopilot post goes ("X"), for the line. */
  platform: string | null;
  /** The first of them, the nearest deadline first. */
  list?: DigestPost[];
};

export type DigestInput = {
  /** Absolute origin of the app, for links in the email (`https://ferreto.io`). */
  appUrl: string;
  /** The founder's local date, already formatted ("Thursday 29 Oct"). */
  dateLabel: string;
  /** The founder's time zone, for times in the email. */
  timezone: string;
  now: Date;
  posts: DigestPosts;
  /** What waits in the Email agent (2026-12-25): it leads the email. Unset reads as nothing. */
  outreach?: OutreachTodo;
  /** "every weekday at 08:00" (`digestScheduleLabel`). */
  schedule: string;
  /** The page that asks before unsubscribing; without it the footer points at Settings. */
  unsubscribeUrl?: string;
  /** Every waiting card, for the send's claim and the Dashboard. */
  waiting: { id: string; title: string; department: string }[];
  /** The Dashboard's: posts published in the last day. Not in the email. */
  wentOut: { title: string; where: string }[];
  /** The Dashboard's: work that failed in the last day. Not in the email. */
  stuck: { title: string; department: string; reason: string }[];
};

export type Digest = {
  subject: string;
  /** The inbox preview line: their words, or what else waits. */
  preview: string;
  text: string;
  html: string;
  /** Nobody to answer, no new email to read and no post due today: the email is not sent. */
  empty: boolean;
  summary: { replies: number; emails: number; followUps: number; posts: number };
};

export const DIGEST_DAYS = ["weekdays", "daily", "monday", "off"] as const;
export type DigestDays = (typeof DIGEST_DAYS)[number];

export function digestScheduleLabel(days: DigestDays, hour: number): string {
  const at = `${String(hour).padStart(2, "0")}:00`;
  if (days === "off") return "never: it is off";
  if (days === "weekdays") return `every weekday at ${at}`;
  if (days === "monday") return `every Monday at ${at}`;
  return `every morning at ${at}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The one HTML escaper of every email lives with the email layout; kept here for the callers that import it. */
export { escapeHtml };


/**
 * What the Email agent has for the founder, the same in the morning email and the weekly report: each person who wrote
 * back with their words, then the emails that are ready by name, then the rest. The first thing carries the one button.
 * A heading that would only repeat the email's `title` is left out.
 */
export function emailWork(todo: OutreachTodo, base: string, title = ""): { text: string[]; html: string; button: boolean } {
  const lines = todoLines(todo);
  const url = (l: TodoLine) => `${base}${l.href}`;
  const text: string[] = [];
  const html: string[] = [];
  const replied = lines.find((l) => l.id === "replies");
  const people = todo.people.filter((p) => p.kind === "reply").slice(0, DIGEST_REPLIES);
  if (replied) {
    text.push(replied.title.toUpperCase(), ...people.flatMap((p) => [`- ${whoIs(p)}`, ...(p.text ? [`  “${p.text}”`] : [])]), `Answer: ${url(replied)}`, "");
    const more = todo.replies - people.length;
    html.push(
      ...people.map((p, i) => replyPanel({ name: p.name, person: p.person, words: p.text || null, ...(i === people.length - 1 ? { action: { href: url(replied), label: people.length > 1 ? "Answer them" : "Answer" } } : {}) })),
      people.length === 0 ? button(url(replied), "Answer") : more > 0 ? paragraph(link(url(replied), `and ${more} more`), { margin: "4px 0 0" }) : "",
    );
  }
  const ready = lines.find((l) => l.id === "ready");
  if (ready) {
    const more = todo.ready - todo.drafts.length;
    const label = todo.ready === 1 ? "Read the email" : `Read the ${todo.ready} emails`;
    text.push(ready.title.toUpperCase(), ...todo.drafts.map((d) => `- ${d.name}: ${d.subject}`), ...(more > 0 && todo.drafts.length ? [`and ${more} more`] : []), `${label}: ${url(ready)}`, "");
    html.push(
      ready.title === title ? "" : sectionTitle(ready.title),
      ...todo.drafts.map((d, i) => item({ first: i === 0, tile: d.name, title: d.name, href: url(ready), note: d.subject })),
      more > 0 && todo.drafts.length ? paragraph(`and ${more} more`, { muted: true, margin: "0" }) : "",
      replied ? paragraph(link(url(ready), label), { margin: "12px 0 0" }) : button(url(ready), label, { margin: "18px 0 0" }),
    );
  }
  const rest = lines.filter((l) => l.id === "back" || l.id === "follow_ups");
  if (rest.length) {
    text.push("ALSO WAITING", ...rest.flatMap((l) => [`- ${l.title}`, ...(l.detail ? [`  ${l.detail}`] : []), `  ${url(l)}`]), "");
    html.push(
      sectionTitle(replied || ready ? "Also waiting" : "Waiting for you"),
      ...rest.map((l, i) => item({ first: i === 0, title: l.title, href: url(l), note: l.detail })),
      replied || ready ? "" : button(url(rest[0]!), rest[0]!.label, { margin: "12px 0 0" }),
    );
  }
  return { text, html: html.join(""), button: lines.length > 0 };
}

function clockIn(iso: string, timezone: string, now: Date): { time: string; today: boolean } {
  const zone = zoneOrUtc(timezone);
  const at = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const today = day(at) === day(now);
  return { time: today ? time : `${new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short" }).format(at)} ${time}`, today };
}

export function buildDigest(input: DigestInput): Digest {
  const base = input.appUrl.replace(/\/$/, "");
  const card = (id: string) => `${base}/app/inbox/${encodeURIComponent(id)}`;
  const { posts } = input;
  const next = posts.nextAt ? clockIn(posts.nextAt, input.timezone, input.now) : null;
  const postDueToday = posts.waiting > 0 && next?.today === true;
  const todo = input.outreach ?? EMPTY_TODO;
  const news = todoIsNews(todo);
  const lines = todoLines(todo);
  const empty = !news && !postDueToday;

  const postsTitle = `${plural(posts.waiting, "post waits", "posts wait")} for you`;
  const postsNext = !next
    ? null
    : posts.autopilot
      ? `${posts.platform ? `The ${posts.platform} post` : "The next one"} goes out at ${next.time} unless you edit or skip it.`
      : `The next one needs your OK by ${next.time}.`;
  const postsLine = posts.waiting === 0 ? null : `${postsTitle}.${postsNext ? ` ${postsNext}` : ""}`;
  const list = (posts.list ?? []).slice(0, DIGEST_POSTS);

  const subject = (news ? lines[0]!.title : posts.waiting ? postsTitle : "Nothing new this morning").slice(0, 150);
  const work = emailWork(todo, base, subject);
  // Their words when someone wrote back, else whose emails are ready, else the posts: never the subject again.
  const second = lines.slice(1).map((l) => l.title);
  const preview = (
    (news ? (lines[0]!.detail ?? (todo.drafts.length ? `For ${todo.drafts.map((d) => d.name).join(", ")}${todo.ready > todo.drafts.length ? " and more" : ""}` : null) ?? second[0]) : null) ??
    (news ? postsLine : postsNext) ??
    input.dateLabel
  ).slice(0, 160);

  const settingsUrl = `${base}/app/settings#notifications`;
  const stopUrl = input.unsubscribeUrl ?? settingsUrl;
  const footerLines = ["Emails go out only when you press Send.", `You get this email ${input.schedule}, when there is something new.`];
  const postsHref = posts.firstId ? card(posts.firstId) : `${base}/app`;

  const text = [
    ...(work.button ? [] : [preview, ""]),
    ...work.text,
    ...(postsLine ? ["POSTS", postsLine, ...list.map((p) => `- ${p.platform ? `${p.platform}: ` : ""}${p.title}`), postsHref, ""] : []),
    "--",
    ...footerLines,
    `Change when it comes: ${settingsUrl}`,
    `Stop these emails: ${stopUrl}`,
    `Questions: ${SUPPORT}`,
  ].join("\n");

  const html = emailLayout({
    preview,
    title: subject,
    date: input.dateLabel,
    body: [
      work.html,
      postsLine
        ? [
            work.button ? sectionTitle(postsTitle) : "",
            postsNext ? paragraph(escapeHtml(postsNext), { muted: true }) : "",
            ...list.map((p, i) => item({ first: i === 0, title: p.title, href: card(p.id), note: p.platform })),
            work.button ? paragraph(link(postsHref, "Review your posts"), { margin: "8px 0 0" }) : button(postsHref, "Review your posts", { color: EMAIL.blue, margin: "14px 0 0" }),
          ].join("")
        : "",
    ].join(""),
    footer: footerLines,
    links: [
      { href: settingsUrl, label: "Change when it comes" },
      { href: stopUrl, label: "Stop these emails" },
      { href: `mailto:${SUPPORT}`, label: SUPPORT },
    ],
  });
  return { subject, preview, text, html, empty, summary: { replies: todo.replies, emails: todo.ready, followUps: todo.followUps, posts: posts.waiting } };
}

// The same address `lib/notify/email.ts` sends from; kept here so this module stays importable by pure checks.
const SUPPORT = "support@ferreto.io";

/**
 * What a card is, in one line of at most 120 characters: the digest and Today both name cards with it (review
 * follow-up S3). One line, because a post's own newlines would land in an email's Subject header.
 */
export function cardTitle(snapshot: Record<string, unknown>): string {
  const s = snapshot;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  // Every kind names itself differently; a schedule card says what goes out and where.
  const pick =
    s.kind === "post" ? str(s.text)
    : s.kind === "reply" ? str(s.title)
    : s.kind === "goal" ? str(s.goal)
    : s.kind === "correction" ? str(s.rule)
    : s.kind === "schedule" ? [str(s.text) ?? str(s.title) ?? "A post", platformName(s.platform)].filter(Boolean).join(" · ")
    : (str(s.title) ?? str(s.text));
  return (pick ?? "A card waits for you").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** A post's first words, without the platform `cardTitle` adds: the email names it beside them. */
function postTitle(snapshot: Record<string, unknown>): string {
  return cardTitle({ kind: "post", text: snapshot.text || snapshot.title });
}

export function platformName(p: unknown): string | null {
  if (typeof p !== "string" || !p) return null;
  if (p.toLowerCase() === "linkedin") return "LinkedIn";
  return p === "x" ? "X" : p.charAt(0).toUpperCase() + p.slice(1);
}

/**
 * Reads one founder's digest content. Works with the founder's session (RLS) or the service role. `since` is when the
 * last morning email went out: emails written after it are news.
 */
export async function loadDigestInput(
  db: SupabaseClient,
  userId: string,
  opts: { appUrl: string; dateLabel: string; now?: Date; timezone?: string; since?: string | null; schedule?: string; unsubscribeUrl?: string; emailOnly?: boolean },
): Promise<DigestInput> {
  // The Dashboard reads only waiting, went out and stuck: `emailOnly: false` skips what only the email shows.
  const emailParts = opts.emailOnly !== false;
  const now = opts.now ?? new Date();
  const dayAgo = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const since = opts.since ?? dayAgo;
  const [waiting, out, stuck, outreach] = await Promise.all([
    db.from("approvals").select("id, kind, department, ref_kind, ref_id, snapshot, expires_at, auto_at, post_at").eq("user_id", userId).eq("status", "waiting").order("created_at").limit(100),
    db.from("content_items").select("idea, platform, final_text").eq("user_id", userId).eq("status", "published").gte("published_at", dayAgo).limit(20),
    db.from("work_orders").select("title, department, error").eq("user_id", userId).eq("status", "failed").gte("updated_at", dayAgo).limit(20),
    // Service role only, as the email is; the Dashboard has its own (`today-input.ts`).
    emailParts ? db.rpc("outreach_todo_for", { p_user: userId, p_since: since }) : Promise.resolve({ data: null, error: null }),
  ]);
  // The Email agent's part never costs the founder the rest of the email.
  if (outreach.error) console.warn("[digest] outreach not read", outreach.error.message);
  for (const r of [waiting, out, stuck]) if (r.error) throw new Error(`digest: ${r.error.message}`);
  type Card = { id: string; kind: string; department: string; ref_kind: string; ref_id: string; snapshot: Record<string, unknown>; expires_at: string | null; auto_at: string | null; post_at: string | null };
  const cards = (waiting.data ?? []) as Card[];
  // A post's deadline: autopilot's time, the time its card expires, or the time it is set to go out. The nearest leads.
  const postCards = cards
    .filter((c) => c.kind === "post" || c.kind === "schedule")
    // Compared as instants: the database writes "+00:00", not "Z".
    .map((c) => ({ c, at: [c.auto_at, c.expires_at, c.post_at].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null }))
    .sort((a, b) => (a.at ? Date.parse(a.at) : Infinity) - (b.at ? Date.parse(b.at) : Infinity));
  const first = postCards[0];
  const posts: DigestPosts = {
    waiting: postCards.length,
    firstId: first?.c.id ?? null,
    nextAt: first?.at ?? null,
    autopilot: !!first?.c.auto_at && first.at === first.c.auto_at,
    platform: first?.c.auto_at ? platformName(first.c.snapshot.platform) : null,
    list: postCards.slice(0, DIGEST_POSTS).map(({ c }) => ({ id: c.id, title: postTitle(c.snapshot), platform: platformName(c.snapshot.platform) })),
  };

  return {
    appUrl: opts.appUrl,
    dateLabel: opts.dateLabel,
    timezone: opts.timezone ?? "UTC",
    now,
    posts,
    outreach: readTodo(outreach.data),
    schedule: opts.schedule ?? "every morning",
    ...(opts.unsubscribeUrl ? { unsubscribeUrl: opts.unsubscribeUrl } : {}),
    waiting: cards.map((r) => ({ id: r.id, title: cardTitle(r.snapshot), department: r.department })),
    wentOut: ((out.data ?? []) as { idea: string; platform: string; final_text: string | null }[]).map((r) => ({
      title: (r.final_text ?? r.idea).slice(0, 120),
      where: r.platform.toUpperCase() === "X" ? "X" : r.platform,
    })),
    stuck: ((stuck.data ?? []) as { title: string; department: string; error: { message?: string } | null }[]).map((r) => ({
      title: r.title,
      department: r.department,
      reason: r.error?.message ?? "It failed.",
    })),
  };
}

/** The founder's local hour, weekday (0 Sunday to 6 Saturday), date and date label in their time zone (unknown zone: UTC). */
export function localClock(now: Date, timezone: string): { hour: number; weekday: number; day: string; dateLabel: string } {
  const zone = zoneOrUtc(timezone);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(now));
  const short = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(now);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(short);
  const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "short" }).format(now);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
  return { hour, weekday, day, dateLabel };
}

/** Whether the morning email may go out on this local weekday. */
export function digestDayAllowed(days: DigestDays, weekday: number): boolean {
  if (days === "off") return false;
  if (days === "weekdays") return weekday >= 1 && weekday <= 5;
  if (days === "monday") return weekday === 1;
  return true;
}

/** What a skipped morning's log row says. */
export const DIGEST_SKIPPED_NOTE = "Nothing new: nobody to answer, no new email to read, no post due";
