/**
 * After the first email (cold outreach spec 06), the pure part: what kind of reply came back, the follow-up templates,
 * which filter of the Replies tab a conversation sits in. Code only, never a model: a "no" is a short, plain no, and
 * anything longer or unclear is a real reply for the founder to read (better one more email to read than a customer
 * blocked by mistake). `replies.check.ts` reads every rule.
 */

import type { Money } from "./numbers";

export type ReplyKind = "reply" | "no" | "auto";

/** The whole new text of a "no" (or each part of it), once punctuation is gone and it is lower case. */
const NO_PHRASES = new Set([
  "no",
  "nope",
  "no thanks",
  "no thank you",
  "no thx",
  "not interested",
  "unsubscribe",
  "stop",
  "remove me",
  "please remove me",
  "remove me please",
  "take me off your list",
  "please take me off your list",
  "dont email me",
  "do not email me",
  "please dont email me",
  "please do not email me",
  "not interested thanks",
  "im not interested",
  "i am not interested",
  "were not interested",
  "we are not interested",
  "please remove me from your list",
  "remove me from your list",
  "remove us",
  "please remove us",
  "unsubscribe me",
  "please unsubscribe",
  "please unsubscribe me",
  "please stop",
  "stop emailing me",
  "please stop emailing me",
]);
/** Said around a no, and nothing on their own. */
const POLITE = new Set(["thanks", "thank you", "thx", "sorry", "hi", "hello", "hey"]);
const NO_MAX = 60;

const AUTO_SUBJECT =
  /^\s*(automatic reply|auto:|autoreply|auto-reply|out of (the )?office)/i;

/** Header names are case-blind; Zernio may give them as an object or as name/value pairs. */
export function headerMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const h of raw) {
      if (h && typeof h === "object") {
        const { name, value } = h as { name?: unknown; value?: unknown };
        if (typeof name === "string" && typeof value === "string")
          out[name.toLowerCase()] = value;
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [name, value] of Object.entries(
      raw as Record<string, unknown>,
    )) {
      if (typeof value === "string") out[name.toLowerCase()] = value;
      else if (Array.isArray(value) && typeof value[0] === "string")
        out[name.toLowerCase()] = value[0];
    }
  }
  return out;
}

export function isAutoReply(
  subject: string | null,
  headers: Record<string, string>,
): boolean {
  const auto = headers["auto-submitted"]?.trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if (
    headers["x-autoreply"] ||
    headers["x-autorespond"] ||
    headers["x-auto-response-suppress"]?.match(/oof|autoreply/i)
  ) {
    return true;
  }
  const precedence = headers["precedence"]?.trim().toLowerCase();
  if (precedence && ["auto_reply", "bulk", "junk"].includes(precedence))
    return true;
  return AUTO_SUBJECT.test(subject ?? "");
}

/** The new text, flattened: lower case, letters and spaces only. */
export function plainWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isNo(text: string): boolean {
  const words = plainWords(text);
  if (words.length === 0 || words.length > NO_MAX) return false;
  if (NO_PHRASES.has(words)) return true;
  // "No thanks, please remove me.": two plain noes. Every part must be one, so "No thanks, but ask Ana" stays a reply.
  // A question is never a no.
  if (text.includes("?")) return false;
  const parts = text.split(/[.,;:!\n]+/).map(plainWords).filter(Boolean);
  return (
    parts.some((part) => NO_PHRASES.has(part)) &&
    parts.every((part) => NO_PHRASES.has(part) || POLITE.has(part))
  );
}

/** The reply's own words: a signature after "-- " and a phone's "Sent from my…" line are not part of it. */
export function newWords(text: string): string {
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (
      /^--\s*$/.test(line) ||
      /^\s*(sent from my|get outlook for)/i.test(line)
    )
      break;
    if (/^\s*>/.test(line)) continue;
    if (line.trim()) lines.push(line.trim());
  }
  return lines.join("\n");
}

/** `text`: the reply without the quoted email under it (Zernio's `clean.text`). */
export function classifyReply(reply: {
  subject: string | null;
  text: string | null;
  headers: Record<string, string>;
}): ReplyKind {
  if (isAutoReply(reply.subject, reply.headers)) return "auto";
  return isNo(newWords(reply.text ?? "")) ? "no" : "reply";
}

/** The mail Gmail's unsubscribe button sends (the List-Unsubscribe mailto): its subject is the word. */
export function isUnsubscribeSubject(subject: string | null): boolean {
  return /^\s*unsubscribe\s*$/i.test(subject ?? "");
}

/** From an address like `Ana <ana@x.com>` or an object Zernio gives, the bare address in lower case. */
export function addressOf(from: unknown): string | null {
  const raw =
    typeof from === "string"
      ? from
      : from && typeof from === "object"
        ? ((from as { email?: unknown; address?: unknown }).email ??
          (from as { address?: unknown }).address)
        : null;
  if (typeof raw !== "string" || raw.length > 1000) return null;
  // A display name can hold anything, an address in angle brackets too: drop quoted text and comments, then the one
  // address left is the sender. Two addresses, or none, is no sender at all.
  const bare = raw
    .replace(/"(?:[^"\\]|\\.)*"/g, " ")
    .replace(/\([^()]*\)/g, " ")
    .trim();
  const angled = [...bare.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)];
  const plain = bare.match(/[^\s<>"(),;:]+@[^\s<>"(),;:]+/g) ?? [];
  const address =
    angled.length === 1 && /^[^<]*<[^<>]+>\s*$/.test(bare)
      ? angled[0][1]
      : angled.length === 0 && plain.length === 1
        ? plain[0]
        : null;
  if (
    !address ||
    address.length > 254 ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)
  )
    return null;
  return address.toLowerCase();
}

export const MAILER = /^(mailer-daemon|postmaster)@/i;

/** Days between them (spec 06 §5). */
export const FOLLOW_UP_DAYS = { 1: 3, 2: 4, close: 7 } as const;

export function greetingName(personName: string | null): string {
  const first = (personName ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}][\p{L}'-]{0,39}$/u.test(first) ? first : "there";
}

/** The follow-up when Ferreto wrote none for this person (`outreach-followup`); the founder edits it. */
export function followUpText(step: 1 | 2, personName: string | null): string {
  const hi = `Hi ${greetingName(personName)},`;
  return step === 1
    ? `${hi} just bringing this back to the top of your inbox in case it got buried. Worth a quick look?`
    : `${hi} last note from me on this. If the timing's wrong, no worries, I won't follow up again.`;
}

/**
 * What Ferreto was never told, left for the founder to fill in: "[add your price]". An email with one in it does not go
 * out; `outreach_reply_begin` refuses the same pattern.
 */
const BLANK = /\[add ([^\]]{1,80})\]/gi;

export type Blank = { start: number; end: number; what: string };

export function answerBlanks(text: string): Blank[] {
  return [...text.matchAll(BLANK)].map((m) => ({ start: m.index, end: m.index + m[0].length, what: m[1].trim() }));
}

/** The thread in the founder's Gmail. Zernio's ids are Gmail's own (docs, 2026-12-24). */
export function gmailThreadUrl(address: string, threadId: string): string {
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${encodeURIComponent(threadId)}`;
}

// The Replies tab ---------------------------------------------------------------------------------------------------

export type ConversationState =
  | "sent"
  | "replied"
  | "not_now"
  | "won"
  | "declined"
  | "bounced"
  | "done";

export type ConversationMessage = {
  kind: "first" | "follow_up" | "answer";
  body: string;
  /** When the founder pressed Send. */
  at: string;
  sentAt: string | null;
  /** Still going out: Zernio has not answered yet. */
  sending: boolean;
  /** Gmail never confirmed it, and it is too late to resume: the founder says if it went out. */
  unconfirmed: boolean;
};

export type Conversation = {
  id: string;
  name: string;
  site: string;
  personName: string | null;
  email: string | null;
  state: ConversationState;
  followups: number;
  nextFollowupAt: string | null;
  /** The next follow-up as Ferreto wrote it for them; null: not yet, or nothing new to say (`followUpText`). */
  followUpDraft: string | null;
  /** "Not now": the day they come back to the top of Replies. */
  returnAt: string | null;
  subject: string;
  threadId: string | null;
  /** Ours, oldest first. */
  messages: ConversationMessage[];
  /** Their latest real reply (auto-replies left out). */
  reply: {
    /** The inbox row: an answer names the reply the founder read, so a newer one is never answered unseen. */
    id: string;
    from: string | null;
    body: string;
    receivedAt: string | null;
    /** The answer Ferreto drafted to it, and when: a newer one replaces it. */
    draft: { body: string; at: string } | null;
    /** Ferreto is writing that answer right now. */
    writing: boolean;
  } | null;
  /** What the founder said this customer is worth; null: not won, or left out. */
  worth: Money | null;
  updatedAt: string;
};

export const REPLY_TABS = [
  "replies",
  "follow_ups",
  "waiting",
  "later",
  "closed",
] as const;
export type ReplyTab = (typeof REPLY_TABS)[number];
export const REPLY_TAB_LABEL: Record<ReplyTab, string> = {
  replies: "Replies",
  follow_ups: "Follow-ups",
  waiting: "Waiting",
  later: "Not now",
  closed: "Closed",
};

export function followUpDue(c: Conversation, now: Date): boolean {
  return (
    c.state === "sent" &&
    c.followups < 2 &&
    c.nextFollowupAt !== null &&
    new Date(c.nextFollowupAt).getTime() <= now.getTime()
  );
}

/** The founder answered their latest reply: it is their turn again. The same rule as `outreach_todo_for`. */
export function isAnswered(c: Conversation): boolean {
  const since = c.reply?.receivedAt ? Date.parse(c.reply.receivedAt) : 0;
  return c.messages.some(
    (m) => m.kind === "answer" && Date.parse(m.at) >= since,
  );
}

/** "Not now", and the day has come. */
export function isBack(c: Conversation, now: Date): boolean {
  return (
    c.state === "not_now" &&
    c.returnAt !== null &&
    Date.parse(c.returnAt) <= now.getTime()
  );
}

/** The opening line for someone who said "not now"; the founder edits it. */
export function backText(personName: string | null): string {
  return `Hi ${greetingName(personName)}, you said to try again around now. Is this a better time?`;
}

/** The days "Not now" offers, as `YYYY-MM-DD` in the founder's own calendar. */
export const LATER_CHOICES = [
  { label: "In 2 weeks", days: 14 },
  { label: "In 1 month", days: 30 },
  { label: "In 3 months", days: 91 },
] as const;
export function dayAfter(days: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function replyTab(c: Conversation, now: Date): ReplyTab {
  if (c.state === "replied") return isAnswered(c) ? "waiting" : "replies";
  if (c.state === "not_now") return isBack(c, now) ? "replies" : "later";
  if (c.state === "sent") return followUpDue(c, now) ? "follow_ups" : "waiting";
  return "closed";
}

export function replyCounts(
  list: Conversation[],
  now: Date,
): Record<ReplyTab, number> {
  const counts: Record<ReplyTab, number> = {
    replies: 0,
    follow_ups: 0,
    waiting: 0,
    later: 0,
    closed: 0,
  };
  for (const c of list) counts[replyTab(c, now)]++;
  return counts;
}

/** Newest activity first, numbered from #1 like the other lists. */
export function filterConversations(
  list: Conversation[],
  tab: ReplyTab,
  now: Date,
): { n: number; c: Conversation }[] {
  return list
    .filter((c) => replyTab(c, now) === tab)
    .sort((a, b) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
    )
    .map((c, i) => ({ n: i + 1, c }));
}

export const CLOSED_LABEL: Record<
  Exclude<ConversationState, "sent" | "replied" | "not_now">,
  string
> = {
  won: "Won",
  declined: "Said no",
  bounced: "Bounced",
  done: "Done",
};

/** The line under a card in Waiting. */
export function waitingLine(c: Conversation): string {
  if (c.state === "replied") return "You answered. Waiting for them to write back.";
  if (c.followups >= 2)
    return "Both follow-ups sent. It closes in a week if they stay quiet.";
  if (!c.nextFollowupAt) return "Waiting for them.";
  const day = new Date(c.nextFollowupAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  return `Follow-up ${c.followups + 1} on ${day}.`;
}
