/** Text that goes into prompts: documents, memory, recent posts. In one place so W1, W2 and the chat say the same. */

import { documentJson } from "../document-prompt";
import { DOCUMENTS } from "../documents";
import { cleanUntrusted, escapeAttribute, escapeForTag } from "../untrusted";
import type { CmoStore, CompetitorInsight, Documents, Goal, ItemRow, Lesson, MemoryTopic, NicheVideoInsight } from "./types";

const DOC_ORDER = ["product", "strategy", "brand", "post_plan", "competitors"] as const;

/** Documents as compact JSON inside <documents>. This is the founder's data, not instructions. */
export function documentsBlock(docs: Documents): string {
  const parts = DOC_ORDER.filter((k) => docs[k]).map(
    (k) => `<document kind="${k}" title="${DOCUMENTS[k].title}">\n${documentJson(docs[k])}\n</document>`,
  );
  return `<documents>\n${parts.join("\n") || "(none yet)"}\n</documents>`;
}

export function memoriesBlock(memories: string[]): string {
  if (!memories.length) return "<memories>(none)</memories>";
  // A memory can quote a stranger (SQL writes Reddit thread titles into them): escaped so it cannot close the block.
  return `<memories>\n${memories.map((m) => `- ${escapeForTag(m)}`).join("\n")}\n</memories>`;
}

/** The goal the founder approved for this week; the plan should serve it. Empty when there is none. */
export function goalBlock(goal: Goal | null): string {
  if (!goal || goal.status !== "approved") return "";
  return `<week_goal approved_by="founder">${goal.goal} (target: ${goal.target} ${goal.metric}). Plan the week so this is reachable.</week_goal>\n\n`;
}

/** Keeps the newest lesson per topic (rows must come newest week first). */
export function latestPerTopic(rows: Lesson[]): Lesson[] {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.topic) ? false : (seen.add(row.topic), true)));
}

/**
 * Memory tier 0: rules the founder approved from their own edits. Read before anything else and stated as rules,
 * because the founder already decided them; lessons and notes are only evidence.
 */
export function correctionsBlock(rules: string[]): string {
  if (!rules.length) return "";
  return `<founder_rules approved_by="founder">\n${rules.map((r) => `- ${r}`).join("\n")}\n</founder_rules>`;
}

/** The sentences of `text` that `keep` accepts, joined again; empty when none is. */
export function keptSentences(text: string, keep: (text: string) => boolean): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => sentence.trim() && keep(sentence))
    .join(" ")
    .trim();
}

/** Weekly lessons (memory tier 3): what the summary learned, read before every plan or draft. */
export function lessonsBlock(lessons: Lesson[]): string {
  if (!lessons.length) return "";
  return `<lessons>\n${lessons.map((l) => `- ${l.topic} (week of ${l.week}): ${l.body}`).join("\n")}\n</lessons>`;
}

/**
 * What a job remembers: the founder's rules first (every topic: a rule from post edits still binds a reply),
 * then the latest lessons for its topic and `general`, then the most important unexpired notes for that topic.
 * Without a topic (the weekly plan) it reads every topic.
 */
export async function recall(store: CmoStore, userId: string, limit: number, topic?: MemoryTopic, keep: (text: string) => boolean = () => true): Promise<string> {
  const [rules, lessons, memories] = await Promise.all([store.corrections(userId), store.lessons(userId), store.memories(userId, limit, topic)]);
  const relevant = topic ? lessons.filter((l) => l.topic === topic || l.topic === "general") : lessons;
  // A lesson is a paragraph the weekly summary wrote, so it is read sentence by sentence: a sentence `keep` refuses
  // ("add the link in each reply") is dropped and the rest of what was learned stays (review of #188).
  const kept = relevant.map((l) => ({ ...l, body: keptSentences(l.body, keep) })).filter((l) => l.body);
  return [correctionsBlock(rules.filter(keep)), lessonsBlock(kept), memoriesBlock(memories.filter(keep))].filter(Boolean).join("\n\n");
}

/**
 * What W7 learned (hooks and formats with URLs): data for the Planner and the X writer, under one rule: adapt, never
 * copy. Older than 21 days is skipped: last month's "working" hook is no longer evidence.
 */
export function insightBlock(insight: CompetitorInsight | null): string {
  if (!insight || Date.now() - new Date(insight.measured_at).getTime() > 21 * 86_400_000) return "";
  // Competitors' posts are outside text: escaped so a post cannot close the tag and speak as the founder.
  const hooks = insight.hooks.map((h) => `- ${escapeForTag(h.pattern)} (${h.lift}x, e.g. "${escapeForTag(h.example)}") ${escapeForTag(h.url)}`).join("\n");
  const ideas = insight.ideas.map((i) => `- ${escapeForTag(i.idea)} (from ${escapeForTag(i.inspired_by)})`).join("\n");
  return `<what_works_now source="competitor research ${insight.measured_at.slice(0, 10)}">\nHooks:\n${hooks}\nFormats: ${escapeForTag(insight.formats.join("; "))}\nIdeas:\n${ideas}\n</what_works_now>`;
}

/**
 * Niche video research for the video brief (P5 R2): each standout short with its hook, format, lift and URL. Outside
 * text, so it goes in its own tag as data; stale after three weeks like competitor research.
 */
export function nicheBlock(insight: NicheVideoInsight | null): string {
  if (!insight || !insight.videos.length || Date.now() - new Date(insight.measured_at).getTime() > 21 * 86_400_000) return "";
  const videos = insight.videos
    .map((v) => `- ${v.platform === "tiktok" ? "TikTok" : "YouTube"} · ${escapeForTag(v.format)} · ${v.lift}x the median · hook: "${escapeForTag(v.hook)}" · why: ${escapeForTag(v.why)} · ${v.url}`)
    .join("\n");
  return `<what_works_on_video source="niche video research ${insight.measured_at.slice(0, 10)}" topics="${escapeAttribute(insight.topics.join(", "))}">\n${videos}\nFormats: ${escapeForTag(insight.formats.join("; "))}\n</what_works_on_video>`;
}

export function postText(item: ItemRow): string {
  return item.final_text ?? (typeof item.body.text === "string" ? item.body.text : "");
}

/** The Brand's words to avoid (`avoid`, moved out of Strategy in wave 3 A4), normalized. */
export function avoidList(docs: Documents): string[] {
  const avoid = docs.brand?.avoid;
  return Array.isArray(avoid) ? avoid.filter((a): a is string => typeof a === "string" && a.trim().length > 0).map((a) => a.trim()) : [];
}

/** The rule every writing prompt adds for `<founder_writing>` (wave 3 B4). */
export const FOUNDER_WRITING_RULE = "<founder_writing> holds pieces the founder wrote themselves and the line they use to say what they make. Match how they write (sentence length, plain words, how they open), never copy their sentences, and when the text says what the founder makes, use their intro line if it is there.";

/**
 * The Brand's writing samples and intro line (wave 3 B4) as data for a writing prompt: the founder pasted them, so
 * they are escaped like any text, and empty when there are none.
 */
export function founderWritingBlock(docs: Documents): string {
  const brand = docs.brand ?? {};
  const samples = (Array.isArray(brand.voice_samples) ? brand.voice_samples : [])
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .slice(0, 5)
    .map((s, i) => `<sample index="${i + 1}">${escapeForTag(cleanUntrusted(s).trim().slice(0, 600))}</sample>`);
  const intro = typeof brand.intro_line === "string" ? cleanUntrusted(brand.intro_line).trim().slice(0, 200) : "";
  if (!samples.length && !intro) return "";
  return `<founder_writing>\n${samples.join("\n")}${intro ? `${samples.length ? "\n" : ""}<intro_line>${escapeForTag(intro)}</intro_line>` : ""}\n</founder_writing>`;
}

/** The product's own name(s) from the product document: "Cal.com" names the product, it is not a link. */
export function productNames(docs: Documents): string[] {
  const name = docs.product?.name;
  return typeof name === "string" && name.trim() ? [name.trim()] : [];
}

/** What the code checks hold a draft to (`CheckRules` in check-post.ts), from the founder's documents. */
export function checkRules(docs: Documents): { avoid: string[]; known: Set<string>; names: string[] } {
  return { avoid: avoidList(docs), known: knownNumbers(docs), names: productNames(docs) };
}

/** Every number in the documents: a draft may use only numbers found here. */
export function knownNumbers(docs: Documents): Set<string> {
  const text = JSON.stringify(docs);
  const known = new Set((text.match(/\d[\d,.]*/g) ?? []).map(normalizeNumber));
  // "5k users" in a document makes "5,000 users" in a post a known number too.
  for (const token of numberTokens(text)) known.add(token.n);
  return known;
}

export function normalizeNumber(raw: string): string {
  return raw.replace(/[,.]+$/, "").replace(/,/g, "");
}

/**
 * The numbers a text states, as checked against the documents: "2,000" → 2000, "5k" → 5000, "3M" → 3000000.
 * `plain` is false when the number was written with a thousands comma or a suffix, which never makes it a year.
 */
export function numberTokens(text: string): { raw: string; n: string; percent: boolean; plain: boolean }[] {
  return [...text.matchAll(/\d[\d,.]*(?:\s?([kKmM])(?![a-zA-Z]))?%?/g)].map((m) => {
    const raw = m[0].trim();
    const percent = raw.endsWith("%");
    const suffix = m[1]?.toLowerCase();
    const digits = normalizeNumber(raw.replace(/%$/, "").replace(/\s?[kKmM]$/, ""));
    const n = suffix ? String(Math.round(Number(digits) * (suffix === "k" ? 1_000 : 1_000_000))) : digits;
    return { raw, n, percent, plain: !suffix && !raw.includes(",") };
  });
}
