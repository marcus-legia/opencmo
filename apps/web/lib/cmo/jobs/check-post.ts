/**
 * Code checks on a post BEFORE a model check costs money: length, words to avoid, made-up numbers, and
 * the product rules for posts (owner, 2026-10-26, `writer.md` §7): no links and no hashtags in a post;
 * hashtags belong only on video captions. A number of 10 or more, or a percentage, must appear in the
 * founder's documents (no invented numbers).
 *
 * Only facts and product rules live here. Writing style (No AI Slop) is advice the writer and the checker
 * read in a skill, never a check that drops a draft.
 */

import { countHashtags, profileOf, targetWords, type PlatformProfile } from "../platforms";
import { POST_FORMAT_PATTERNS, slopIssues } from "../slop";
import { xLength } from "@/lib/departments/publish/split";

import { normalizeNumber, numberTokens } from "./context";

/**
 * X's limit, taken from the platform profile rather than written down again (owner, 2026-12-14). It was 280 here
 * long after the owner dropped that cap on 2026-11-28 — X keeps 4,000 on Premium — so every eval run marked real
 * posts as too long and the harness read worse than the writer was. The job itself was never wrong: it passes the
 * profile to `checkPostFor`. Only this default was stale.
 */
export const X_LIMIT = profileOf("x")?.limit ?? 4000;

/** `names`: the founder's own product name(s), which may look like a domain ("Cal.com") and are not links. */
/**
 * `allowSlop`: the no-ai-slop patterns the founder's own writing uses, which pass the gate for them (`lib/cmo/slop.ts`).
 * `noProduct`: this post may not pitch the product, so a version that names it (`names`) is refused. Set by a brief
 * that asks for no pitch, and by a post written from a pillar that is not the product pillar (2026-12-12): the
 * pillar's own prompt rule said so and a draft still named the product, so the gate holds it.
 */
export type CheckRules = { avoid: string[]; known: Set<string>; names?: string[]; allowSlop?: ReadonlySet<string>; noProduct?: boolean };

/** A brief that asks for no product pitch ("No product pitch", "don't mention Ferreto", "no promo"). */
const NO_PITCH = /\bno (?:product )?(?:pitch|plug|promo(?:tion)?|product mention)s?\b|\b(?:don['’]t|do not|never) (?:pitch|plug|promote|mention|name)\b/i;

export function asksNoPitch(brief: string): boolean {
  return NO_PITCH.test(brief);
}

/**
 * The rules for one brief. The founder's own brief (CMO chat, Write it) carries facts they gave: its numbers count as
 * known, as the documents' do. A brief the planner wrote does not: its numbers must still be in the documents. Either
 * kind can ask for no product pitch.
 */
export function briefRules(rules: CheckRules, brief: string, fromFounder: boolean): CheckRules {
  const known = new Set(rules.known);
  if (fromFounder) {
    for (const raw of brief.match(/\d[\d,.]*/g) ?? []) known.add(normalizeNumber(raw));
    for (const token of numberTokens(brief)) known.add(token.n);
  }
  return { ...rules, known, ...(asksNoPitch(brief) ? { noProduct: true } : {}) };
}

/**
 * Always a link: a URL, a `www.` address, or a domain with a path ("ferreto.io/pricing"), but not a code file name
 * with a slash after it ("Next.js/React"). SQL's `caption_check` holds the same; the cases are
 * `packages/contracts/link-cases.json`.
 */
const URL_LIKE = /\bhttps?:\/\/|\bwww\.[a-z0-9-]+|\b[a-z0-9][a-z0-9-]*\.(?!(?:jsx?|tsx?|mjs|py|rb|css|html?|md|json|ya?ml|txt|sql|vue|svelte)\/)[a-z]{2,}\/\S/i;
/** A bare domain on a TLD people link to ("acme.io"); not "Next.js". */
const BARE_DOMAIN = /\b[a-z0-9][a-z0-9-]*\.(?:com|io|ai|co|app|dev|net|org|so|xyz|me|ly|gg|sh|to|tv|link|site|online|store|tech|page|info|biz|us|uk)\b(?!\.\w)/gi;

/** A link, except a bare domain that is the founder's own product name (`names`, from the product document). */
export function hasLink(text: string, names: readonly string[] = []): boolean {
  if (URL_LIKE.test(text)) return true;
  const own = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  return [...text.matchAll(BARE_DOMAIN)].some((m) => !own.has(m[0].toLowerCase()));
}
/** Hashtags the way the platforms count them ("#buildinpublic", not "#1" or "C#"), the same count the cards show. */
export const hashtagCount = countHashtags;

/** Openings that say "this is an example": "Say 100 people…", "You have $200…". */
const SUPPOSE = /^["“]?(?:say|imagine|suppose)\s+(?!hello\b)/i;
const SUPPOSE_READER = /^["“]?(?:if|you have)\b/i;
/** A sentence about the founder is a claim whatever it opens with. */
const ABOUT_US = /\b(?:we|we['’]\w+|our|ours|us|my|mine|i|i['’]\w+)\b/i;

/**
 * The text without its openly hypothetical sentences (owner, 2026-12-22): a number in "Say 100 people reach your
 * page" or in "100 free users, or 12 paying ones?" is an example the reader sees as one. A percentage stays a claim
 * unless the sentence says "say", "imagine" or "suppose".
 */
export function withoutHypotheticals(text: string): string {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => {
      const s = sentence.trim();
      if (ABOUT_US.test(s)) return true;
      if (SUPPOSE.test(s)) return false;
      const example = SUPPOSE_READER.test(s) || (/\bor\b/i.test(s) && s.endsWith("?"));
      return !example || /\d\s?%/.test(s);
    })
    .join("\n");
}

/** Words the strategy says to avoid, and numbers the documents do not hold: the fact checks every kind shares. */
export function factIssues(text: string, rules: CheckRules, claims = text): string[] {
  const issues: string[] = [];
  const lower = text.toLowerCase();
  for (const word of rules.avoid) {
    const w = word.toLowerCase();
    if (w.length >= 3 && lower.includes(w)) issues.push(`It uses "${word}", which your strategy says to avoid.`);
  }
  // "2,000 users" is not the year 2000, and "5k users" is not 5: both are counts the documents must hold.
  for (const { raw, n, percent, plain } of numberTokens(claims)) {
    if (!percent && Number(n) < 10) continue;
    if (plain && /^(19|20)\d\d$/.test(n)) continue;
    if (!rules.known.has(n)) issues.push(`It says ${raw}, a number that is not in your documents.`);
  }
  return issues;
}

/** `limit` and `platform` come from the post's profile; X when not given. */
export function checkPost(text: string, rules: CheckRules, profile: { limit: number; platform: string } = { limit: X_LIMIT, platform: "X" }): string[] {
  const t = text.trim();
  if (!t) return ["The post is empty."];
  const issues: string[] = [];
  // X counts links as 23 and emojis, CJK and accented Vietnamese as 2 (`xLength`); the larger count keeps every
  // post the 280-character thread schemas take.
  const length = /^X\b/.test(profile.platform) ? Math.max([...t].length, xLength(t)) : [...t].length;
  if (length > profile.limit) issues.push(`It is ${length} characters; ${profile.platform} allows ${profile.limit}.`);
  issues.push(...factIssues(t, rules, withoutHypotheticals(t)));
  if (hasLink(t, rules.names)) issues.push("It has a link. Posts carry no links.");
  if (hashtagCount(t)) issues.push("It has a hashtag. Posts carry no hashtags; they go only on video captions.");
  issues.push(...slopIssues(t, new Set<string>([...POST_FORMAT_PATTERNS, ...(rules.allowSlop ?? [])])));
  if (rules.noProduct) {
    const named = (rules.names ?? []).find((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(t));
    if (named) issues.push(`It names ${named}, and this post is not a product post: no product pitch. Help the reader without the product.`);
  }
  return issues;
}

/** Words in a post, as a reader counts them. */
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Outside the platform's word range (`targetWords`, LinkedIn's 100 to 200): advice for the one fix round, never a
 * reason to drop a version. Null on a platform with no range (X, Threads) or inside it.
 */
export function lengthProblem(text: string, profile: Pick<PlatformProfile, "id">): string | null {
  const range = targetWords(profile);
  if (!range) return null;
  const n = wordCount(text);
  if (n < range[0]) return `It is too short: ${n} words; aim for ${range[0]} to ${range[1]}.`;
  if (n > range[1]) return `It is too long: ${n} words; aim for ${range[0]} to ${range[1]}.`;
  return null;
}
