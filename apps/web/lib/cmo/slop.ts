/**
 * The no-ai-slop gate (owner, 2026-11-12): the stock patterns that make a post read as AI are refused in code, not only
 * advised in the prompt. A draft that shows one goes back to the writer with the fix; a version that still shows one
 * is dropped. The prompt-level guidance (`skills/no-ai-slop.md`) stays for everything a pattern list cannot catch.
 *
 * The founder's own writing wins: a pattern found in their rules or in a draft they edited is their voice, not slop,
 * and is let through for them (`founderPatterns`). Drafts approved as written are not their writing and do not count.
 */

import { STOCK_PATTERNS } from "./jobs/eval/style";

/** A pattern is a regex, or a test on the whole text when its shape (lines, paragraphs) is the tell. */
type Test = RegExp | ((text: string) => boolean);

/** A bulleted or numbered line. */
const LIST_ITEM = /^(?:[-•*]|\d+[.)])\s/;

/** The sentences of a paragraph, split after . ! or ? when a capital, a digit or a quote follows. */
const sentencesOf = (paragraph: string) => paragraph.split(/(?<=[.!?])\s+(?=[A-Z0-9"'“‘])/).filter((s) => s.trim());

/**
 * A line break after nearly every sentence: four or more paragraphs, at least four in five of them one short sentence.
 * Opus posts break lines in 97.7% of posts, people in 59.3% (Inkling METHODOLOGY, 2026-11-30). Long one-sentence
 * paragraphs are left alone: the tell is a stack of short one-liners.
 */
export function lineSpam(text: string): boolean {
  // A list item is a list, not a one-line paragraph.
  const paragraphs = text.split(/\n+/).map((p) => p.trim()).filter((p) => p && !LIST_ITEM.test(p));
  if (paragraphs.length < 4) return false;
  const single = paragraphs.filter((p) => sentencesOf(p).length <= 1);
  const words = paragraphs.map((p) => p.split(/\s+/).length).sort((a, b) => a - b);
  return single.length / paragraphs.length >= 0.8 && words[Math.floor(words.length / 2)]! <= 14;
}

/**
 * Three or more short lines in a row with no full stop: a stack of labels or fragments ("Trained for $0 / 619 tweets /
 * Graded by…"). A bulleted or numbered list is a list, not this.
 */
export function fragmentStack(text: string): boolean {
  let run = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const fragment = line.length > 0 && line.length <= 40 && !/[.?!:]$/.test(line) && !LIST_ITEM.test(line) && !line.startsWith("#");
    run = fragment ? run + 1 : 0;
    if (run >= 3) return true;
  }
  return false;
}

/** Pattern → what to do instead, as the fix round reads it. */
const GATE = {
  ...STOCK_PATTERNS,
  /** A spaced en dash or a double hyphen used as an em dash. */
  dash: [/\s[–]\s|\s--\s/],
  /** Headline formulas: the post states the thing instead of teasing it. */
  headline: [
    /\bthe (?:secret|key) to\b/i,
    /\bthe hidden\b[^.?!\n]{0,40}\b(?:cost|truth|reason|danger|price|problem)s?\b/i,
    /\bthe (?:danger|dangers|problem|truth) (?:of|with|about)\b[^.?!\n]{0,80}\b(?:and|–|-|—|:)\s*why\b/i,
    // "This is what our onboarding looks like now" is a plain line; "this is why/how" and "here's why/how/what" tease.
    /\bhere['’]s (?:why|how|what)\b|\bthis is (?:why|how)\b/i,
    /\bwhy [^.?!\n]{2,60}\b(?:beats|wins over|trumps)\b/i,
  ],
  /** Hype words the guidance always cuts. */
  hype: [
    /\b(?:game[- ]?changer|game[- ]?changing|this changes everything|revolutioni[sz]e|supercharge|unlock(?:s|ing)? (?:the|your)|next[- ]level|level up|delve|leverage|seamless(?:ly)?|cutting[- ]edge|paradigm shift|skyrocket|10x your)\b/i,
  ],
  /** A post that ends by asking the reader something to bait replies ("Which would you open first?"). */
  closing_question: [/[.!]\s+[^.!?\n]{3,140}\?\s*$/],
  /** "Not a X. Not a Y. A Z." / "No X. No Y. Just Z.": two sentences in a row opening with the same "Not" or "No". */
  negative_list: [/(?:^|[.!?]\s+|\n)(not|no)\s+[^.?!\n]{1,40}[.!]\s+\1\s+[^.?!\n]{1,40}[.!]/i],
  /** Lines that tell the reader how to read the text ("Read that again", "That's the whole trick"). */
  metadiscourse: [/\b(?:read that again|let that sink in|that last part matters|this (?:distinction|part) matters|the key (?:point|takeaway) is|that['’]s the whole (?:thing|point|trick|game))\b/i],
  /**
   * A judgment instead of help: the most common phrases of the 2,313 accounts blocked on X for AI replies
   * (blockedforaireply.com, 7,820 English replies read 2026-12-01: "the hard part" in 200, "is the real/whole…" in 168).
   */
  aphorism: [
    /\b(?:is|are|was)\s+(?:the|where the)\s+(?:real|actual|true|hard|hardest|easy|whole|only|quiet|ultimate)\s+(?:part|test|unlock|question|moat|story|bottleneck|game|signal|shift|lesson|trick|tell|job|work|problem|win|edge)\b/i,
    /\bthe (?:hard|hardest|easy|tricky|scary) part\b/i,
    /\bthe real (?:question|test|unlock|moat|bottleneck)\b/i,
    /\b(?:was|is)\s+never\s+the\s+(?:problem|issue|bottleneck|hard part|point)\b/i,
    /\bmatters?\s+more\s+than\b/i,
    /\bdoing (?:a lot of|the) (?:heavy )?lifting\b/i,
    /\b(?:is|was) the right call\b/i,
  ],
  /** Networking lines the blocked reply accounts closed with. */
  connect: [/\b(?:happy|love|would love|glad) to connect\b|\blet['’]s connect\b|\bwould love to collab/i],
  line_spam: [lineSpam],
  fragment_stack: [fragmentStack],
} as const satisfies Record<string, readonly Test[]>;

export type SlopPattern = keyof typeof GATE;

const FIX: Record<SlopPattern, string> = {
  binary_contrast: 'It uses a "not X, it\'s Y" contrast. Say Y directly.',
  faux_insight: 'It flatters itself as the lone expert ("what most people miss"). Cut the setup and state the claim.',
  throat_clearing: 'It opens with throat-clearing ("Here\'s the thing"). Start with the point.',
  colon_reveal: "It uses a colon reveal (a label, a colon, then a dramatic reveal). Write it as one plain sentence.",
  rhetorical_setup: 'It uses a rhetorical setup ("What if I told you"). Make the point.',
  recap_ending: 'It ends on a recap ("Ultimately, …"). End on the last concrete point.',
  em_dash: "It uses an em dash. Short copy uses none: use a period or a comma.",
  dash: "It uses a dash between clauses. Use a period or a comma.",
  headline: 'It reads like a headline formula ("the secret to", "the hidden cost", "here\'s why", "X beats Y"). Say the thing plainly.',
  hype: "It uses a hype word. Use a plain word, or a fact from the documents.",
  closing_question: "It ends with a question to bait replies. End on the point itself.",
  negative_list: 'It lists what something is not ("Not X. Not Y. A Z."). Say what it is.',
  metadiscourse: 'It tells the reader how to read it ("Read that again", "That\'s the whole trick"). Cut the line.',
  aphorism: 'It rates the topic instead of adding to it ("the hard part", "the real test", "matters more than", "was never the problem"). Say the concrete thing behind it, or cut the line.',
  connect: 'It closes with a networking line ("let\'s connect"). Cut it.',
  line_spam: "It breaks the line after nearly every sentence. Write it as sentences in paragraphs, with a break only where the thought changes.",
  fragment_stack: "It stacks short lines as labels or fragments. Write them as sentences.",
};

/**
 * What a post may do that a reply, a caption or a script may not (owner, 2026-12-22): end by asking the reader
 * something, put one thing on each line, and invite people to connect. The post formats that work are built that way
 * (a four-line intro, a list that asks what is missing, a tiny story in dialogue, a price breakdown), so posts follow
 * the formats instead of being refused for them.
 */
export const POST_FORMAT_PATTERNS: ReadonlySet<SlopPattern> = new Set(["closing_question", "line_spam", "fragment_stack", "connect"]);

const NAMES = Object.keys(GATE) as SlopPattern[];

/** The gate's patterns a text shows. */
export function slopPatterns(text: string): SlopPattern[] {
  return NAMES.filter((name) => (GATE[name] as readonly Test[]).some((test) => (typeof test === "function" ? test(text) : test.test(text))));
}

/** What to do instead of a pattern, as one line (the Composer shows it under the founder's sentence). */
export function slopFix(pattern: SlopPattern): string {
  return FIX[pattern];
}

/** The patterns the founder's own writing uses: those are their voice and pass the gate for them. */
export function founderPatterns(texts: readonly string[]): Set<SlopPattern> {
  const found = new Set<SlopPattern>();
  for (const text of texts) for (const name of slopPatterns(text)) found.add(name);
  return found;
}

/** One line per pattern found and not allowed, each with its fix; empty when the text passes. */
export function slopIssues(text: string, allow: ReadonlySet<string> = new Set()): string[] {
  return slopPatterns(text)
    .filter((name) => !allow.has(name))
    .map((name) => FIX[name]);
}
