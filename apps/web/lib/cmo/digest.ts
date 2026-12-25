/**
 * The morning email (wave 2, B1; `docs/plans/cmo/2026-11-19-wave2-plan.md` §4): people asking first, then the
 * founder's replies someone answered, then one line for posts. A template, no model call. Links only open things
 * behind login (mail scanners open links), so nothing in it decides.
 *
 * `lib/notify/send.ts` emails it. The Dashboard reads `waiting`, `wentOut` and `stuck` from the same loader; the email
 * itself no longer shows what went out or what is stuck (the founder acts on people, not on our job log).
 */

import { emailLayout, escapeHtml, item, link, paragraph, sectionTitle, button, EMAIL } from "@/lib/notify/layout";

import { EMPTY_TODO, readTodo, todoIsNews, todoLines, type OutreachTodo } from "@/lib/outreach/todo";

import { matchLabel, zoneOrUtc } from "./match";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PLATFORM_LABEL, SALES_PLATFORMS } from "./social/conversations";

/** People rows in the email, strongest first. */
export const DIGEST_PEOPLE = 3;
/** Follow-up rows in the email. */
export const DIGEST_FOLLOW_UPS = 2;
/** The Sales screen's line between Strong and Good match (`components/today/AgentSales.tsx`). */
export { STRONG_MATCH } from "./match";

/** A person asking: an open reply card. */
export type DigestPerson = {
  approvalId: string;
  /** The thread's title. */
  title: string;
  /** Where: "r/SaaS", "Hacker News". */
  source: string;
  score: number;
  /** Their own words (the Pain or Evidence quote the scan kept), without quote marks. */
  quote: string | null;
  /** Found since the last morning email. */
  isNew: boolean;
};

/** One of the founder's replies that someone answered (`reply-outcomes`). */
export type DigestFollowUp = { title: string; source: string; replies: number; url: string };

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
};

export type DigestInput = {
  /** Absolute origin of the app, for links in the email (`https://ferreto.io`). */
  appUrl: string;
  /** The founder's local date, already formatted ("Thursday 29 Oct"). */
  dateLabel: string;
  /** The founder's time zone, for times in the email. */
  timezone: string;
  now: Date;
  people: DigestPerson[];
  followUps: DigestFollowUp[];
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
  /** The inbox preview line: the strongest quote, or what the email is about. */
  preview: string;
  text: string;
  html: string;
  /** No new person, no follow-up and no post due today: the email is not sent. */
  empty: boolean;
  summary: { people: number; followUps: number; posts: number; replies?: number; emails?: number };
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

/** The small line over each row of "Your emails". */
export const WORK_META = { replies: "Replies", back: "Not now, until today", follow_ups: "Follow-ups", ready: "Drafts" } as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The one HTML escaper of every email lives with the email layout; kept here for the callers that import it. */
export { escapeHtml };


/** Sources in the order they first appear, joined for a sentence: "r/SaaS, r/startups and Hacker News". */
function sourceList(sources: string[]): string {
  const unique = [...new Set(sources)].slice(0, 3);
  return unique.length <= 1 ? (unique[0] ?? "") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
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
  const people = [...input.people].sort((a, b) => b.score - a.score).slice(0, DIGEST_PEOPLE);
  const fresh = input.people.filter((p) => p.isNew);
  const followUps = input.followUps.slice(0, DIGEST_FOLLOW_UPS);
  const { posts } = input;
  const next = posts.nextAt ? clockIn(posts.nextAt, input.timezone, input.now) : null;
  const postDueToday = posts.waiting > 0 && next?.today === true;
  const todo = input.outreach ?? EMPTY_TODO;
  const work = todoLines(todo);
  const empty = !todoIsNews(todo) && fresh.length === 0 && followUps.length === 0 && !postDueToday;

  const postsLine =
    posts.waiting === 0
      ? null
      : `${plural(posts.waiting, "post waits", "posts wait")} for you.` +
        (next
          ? posts.autopilot
            ? ` ${posts.platform ? `The ${posts.platform} post` : "The next one"} goes out at ${next.time} unless you edit or skip it.`
            : ` The next one needs your OK by ${next.time}.`
          : "");

  const subject = (
    todoIsNews(todo)
      ? work[0]!.title
      : fresh.length
      ? `${plural(fresh.length, "person is", "people are")} asking on ${sourceList(fresh.map((p) => p.source))}`
      : followUps.length
        ? `Someone answered your reply on ${followUps[0]!.source}`
        : posts.waiting
          ? `${plural(posts.waiting, "post waits", "posts wait")} for you`
          : `Nothing new this morning`
  ).slice(0, 150);
  const strongest = [...fresh].sort((a, b) => b.score - a.score).find((p) => p.quote) ?? people.find((p) => p.quote);
  const preview = (todoIsNews(todo) && work[0]!.detail ? work[0]!.detail : strongest?.quote ? `“${strongest.quote}”` : (postsLine ?? input.dateLabel)).slice(0, 160);

  const settingsUrl = `${base}/app/settings#notifications`;
  const stopUrl = input.unsubscribeUrl ?? settingsUrl;
  const footerLines = [
    "Replies are never posted for you. You post them yourself, from your own account.",
    `You get this email ${input.schedule}.`,
  ];

  const text = [
    preview,
    "",
    ...(work.length
      ? ["YOUR EMAILS", ...work.flatMap((l) => [`- ${l.title}`, ...(l.detail ? [`  ${l.detail}`] : []), `  ${base}${l.href}`]), ""]
      : []),
    ...(people.length
      ? [
          "PEOPLE ASKING",
          ...people.flatMap((p) => [
            `- ${p.source} · ${matchLabel(p.score)}${p.isNew ? " · new" : ""}`,
            `  ${p.title}`,
            ...(p.quote ? [`  “${p.quote}”`] : []),
            `  ${card(p.approvalId)}`,
          ]),
          "",
        ]
      : []),
    ...(followUps.length
      ? [
          "FOLLOW UP",
          ...followUps.flatMap((f) => [`- ${plural(f.replies, "reply", "replies")} to your answer on ${f.source}`, `  ${f.title}`, `  ${f.url}`]),
          "",
        ]
      : []),
    ...(postsLine ? ["POSTS", `${postsLine} ${posts.firstId ? card(posts.firstId) : `${base}/app`}`, ""] : []),
    "--",
    ...footerLines,
    `Change when it comes: ${settingsUrl}`,
    `Stop these emails: ${stopUrl}`,
    `Questions: ${SUPPORT}`,
  ].join("\n");

  const postsHref = posts.firstId ? card(posts.firstId) : `${base}/app`;
  // The one button opens the first thing to do: the emails, else the top person, else the follow-up, else the posts.
  const cta = work.length ? { href: `${base}${work[0]!.href}`, label: work[0]!.id === "replies" ? "Answer in Ferreto" : "Open in Ferreto" } : people.length ? { href: card(people[0]!.approvalId), label: "Open in Ferreto" } : postsLine ? { href: postsHref, label: "Review your posts" } : null;
  const html = emailLayout({
    preview,
    eyebrow: "Morning email",
    title: subject,
    subtitle: input.dateLabel,
    body: [
      work.length
        ? sectionTitle("Your emails") + work.map((l, i) => item({ first: i === 0, meta: WORK_META[l.id], title: l.title, href: `${base}${l.href}`, note: l.detail })).join("")
        : "",
      people.length
        ? sectionTitle("People asking") +
          people
            .map((p, i) => item({ first: i === 0, meta: `${p.source} · ${matchLabel(p.score)}`, badge: p.isNew ? "New" : null, title: p.title, href: card(p.approvalId), quote: p.quote }))
            .join("") +
          ""
        : "",
      followUps.length
        ? sectionTitle("Follow up") +
          followUps.map((f, i) => item({ first: i === 0, meta: `${plural(f.replies, "reply", "replies")} to your answer on ${f.source}`, title: f.title, href: f.url })).join("")
        : "",
      postsLine ? sectionTitle("Posts") + paragraph(link(postsHref, postsLine, EMAIL.ink), { margin: "0" }) : "",
      cta ? button(cta.href, cta.label) : "",
    ].join(""),
    footer: footerLines,
    links: [
      { href: settingsUrl, label: "Change when it comes" },
      { href: stopUrl, label: "Stop these emails" },
      { href: `mailto:${SUPPORT}`, label: SUPPORT },
    ],
  });
  return { subject, preview, text, html, empty, summary: { people: people.length, followUps: followUps.length, posts: posts.waiting, ...(work.length ? { replies: todo.replies, emails: todo.ready } : {}) } };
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

function platformName(p: unknown): string | null {
  if (typeof p !== "string" || !p) return null;
  return p === "x" ? "X" : p.charAt(0).toUpperCase() + p.slice(1);
}

/** "r/SaaS" or the platform's name, for a sales thread. */
function sourceOf(platform: string | null, community: string | null): string {
  const known = SALES_PLATFORMS.find((p) => p === platform) ?? "reddit";
  const c = (community ?? "").trim();
  return (c || PLATFORM_LABEL[known]).slice(0, 60);
}

/** The thread's own words: Pain first, then Evidence, as the scan stored them (with curly quotes). */
export function personQuote(parts: unknown): string | null {
  if (!Array.isArray(parts)) return null;
  for (const label of ["Pain", "Evidence"]) {
    const part = parts.find((p) => (p as { label?: unknown })?.label === label) as { evidence?: unknown; score?: unknown } | undefined;
    const ev = typeof part?.evidence === "string" ? part.evidence.trim() : "";
    // Only a quote: the scan writes "No clear pain in their words" when it found none.
    if (!/^[“"]/.test(ev) || (typeof part?.score === "number" && part.score <= 0)) continue;
    const words = ev.replace(/^[“"]+|[”"]+$/g, "").replace(/\s+/g, " ").trim();
    if (words) return words.length > 220 ? `${words.slice(0, 217).trimEnd()}...` : words;
  }
  return null;
}

/**
 * Reads one founder's digest content. Works with the founder's session (RLS) or the service role. `since` is when the
 * last morning email went out: people found after it are new, and follow-ups checked after it are shown.
 */
export async function loadDigestInput(
  db: SupabaseClient,
  userId: string,
  opts: { appUrl: string; dateLabel: string; now?: Date; timezone?: string; since?: string | null; schedule?: string; unsubscribeUrl?: string; emailOnly?: boolean },
): Promise<DigestInput> {
  // The Dashboard reads only waiting, went out and stuck: `emailOnly: false` skips the email's follow-up and thread reads,
  // so a failure there never drops the Dashboard's block (review of #238).
  const emailParts = opts.emailOnly !== false;
  const now = opts.now ?? new Date();
  const dayAgo = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const since = opts.since ?? dayAgo;
  const [waiting, out, stuck, answered, outreach] = await Promise.all([
    db.from("approvals").select("id, kind, department, ref_kind, ref_id, snapshot, expires_at, auto_at, post_at").eq("user_id", userId).eq("status", "waiting").order("created_at").limit(100),
    db.from("content_items").select("idea, platform, final_text").eq("user_id", userId).eq("status", "published").gte("published_at", dayAgo).limit(20),
    db.from("work_orders").select("title, department, error").eq("user_id", userId).eq("status", "failed").gte("updated_at", dayAgo).limit(20),
    !emailParts
      ? Promise.resolve({ data: [], error: null })
      : db
      .from("cmo_draft_outcomes")
      .select("item_id, outcome_replies, outcome_url")
      .eq("user_id", userId)
      .eq("department", "sales")
      .eq("outcome_status", "found")
      .gt("outcome_replies", 0)
      .gte("outcome_checked_at", since)
      .order("outcome_checked_at", { ascending: false })
      .limit(DIGEST_FOLLOW_UPS),
    // Service role only, as the email is; the Dashboard has its own (`today-input.ts`).
    emailParts ? db.rpc("outreach_todo_for", { p_user: userId, p_since: since }) : Promise.resolve({ data: null, error: null }),
  ]);
  // The Email agent's part never costs the founder the rest of the email.
  if (outreach.error) console.warn("[digest] outreach not read", outreach.error.message);
  for (const r of [waiting, out, stuck, answered]) if (r.error) throw new Error(`digest: ${r.error.message}`);
  type Card = { id: string; kind: string; department: string; ref_kind: string; ref_id: string; snapshot: Record<string, unknown>; expires_at: string | null; auto_at: string | null; post_at: string | null };
  const cards = (waiting.data ?? []) as Card[];
  const replyCards = cards.filter((c) => c.kind === "reply" && c.ref_kind === "opportunity");
  const outcomes = (answered.data ?? []) as { item_id: string; outcome_replies: number; outcome_url: string | null }[];
  const threadIds = [...new Set([...replyCards.map((c) => c.ref_id), ...outcomes.map((o) => o.item_id)])];
  type Thread = { id: string; platform: string | null; community: string | null; title: string; url: string; score: number; score_parts: unknown; created_at: string };
  let threads = new Map<string, Thread>();
  if (emailParts && threadIds.length) {
    const r = await db.from("opportunities").select("id, platform, community, title, url, score, score_parts, created_at").eq("user_id", userId).in("id", threadIds);
    if (r.error) throw new Error(`digest: ${r.error.message}`);
    threads = new Map(((r.data ?? []) as Thread[]).map((t) => [t.id, t]));
  }

  const people = replyCards.flatMap((c): DigestPerson[] => {
    const t = threads.get(c.ref_id);
    if (!t) return [];
    return [{
      approvalId: c.id,
      title: t.title.replace(/\s+/g, " ").trim().slice(0, 200) || cardTitle(c.snapshot),
      source: sourceOf(t.platform, t.community),
      score: Math.max(0, Math.min(100, Math.round(Number(t.score) || 0))),
      quote: personQuote(t.score_parts),
      isNew: Date.parse(t.created_at) > Date.parse(since),
    }];
  });
  const followUps = outcomes.flatMap((o): DigestFollowUp[] => {
    const t = threads.get(o.item_id);
    if (!t) return [];
    return [{ title: t.title.replace(/\s+/g, " ").trim().slice(0, 200), source: sourceOf(t.platform, t.community), replies: o.outcome_replies, url: o.outcome_url || t.url }];
  });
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
  };

  return {
    appUrl: opts.appUrl,
    dateLabel: opts.dateLabel,
    timezone: opts.timezone ?? "UTC",
    now,
    people,
    followUps,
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

/** The founder's local hour, weekday (0 Sunday to 6 Saturday) and date label in their time zone (unknown zone: UTC). */
export function localClock(now: Date, timezone: string): { hour: number; weekday: number; dateLabel: string } {
  const zone = zoneOrUtc(timezone);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(now));
  const short = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(now);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(short);
  const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "short" }).format(now);
  return { hour, weekday, dateLabel };
}

/** Whether the morning email may go out on this local weekday. */
export function digestDayAllowed(days: DigestDays, weekday: number): boolean {
  if (days === "off") return false;
  if (days === "weekdays") return weekday >= 1 && weekday <= 5;
  if (days === "monday") return weekday === 1;
  return true;
}

/** What a skipped morning's log row says. */
export const DIGEST_SKIPPED_NOTE = "Nothing new: no person, follow-up or post due";
