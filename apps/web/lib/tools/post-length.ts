/**
 * The free character counter (`/social-media-character-counter`): one text measured the way each network counts it.
 * X's weights and the thread cutter are the ones that publish posts (`publish/split.ts`), so the tool and the product
 * agree. Pure: it runs in the reader's browser.
 */
import { MAX_THREAD_PARTS, postLength, splitPost, THREADS_LIMIT, X_FREE_LIMIT, xLength } from "../departments/publish/split";

export type Network = "x" | "threads" | "linkedin" | "facebook" | "reddit";
/** `limit` is what the network takes, not what Ferreto writes to (`platforms.json` leaves headroom). */
export const NETWORK_LIMITS: { id: Network; name: string; limit: number; note: string; measure: (text: string) => number; thread: boolean }[] = [
  { id: "x", name: "X", limit: X_FREE_LIMIT, note: "Free account. A link counts as 23 and an emoji as 2.", measure: xLength, thread: true },
  { id: "threads", name: "Threads", limit: THREADS_LIMIT, note: "Each post in a chain gets its own 500.", measure: postLength, thread: true },
  { id: "linkedin", name: "LinkedIn", limit: 3000, note: "About 140 characters show on a phone before \u201csee more\u201d.", measure: postLength, thread: false },
  { id: "facebook", name: "Facebook", limit: 63_206, note: "Long posts fold in the feed after a few lines.", measure: postLength, thread: false },
  { id: "reddit", name: "Reddit body", limit: 40_000, note: "The title is separate and stops at 300.", measure: postLength, thread: false },
];
/** Where LinkedIn folds a post on a phone, about. The same number as `platforms.json`. */
export const LINKEDIN_FOLD = 140;

/** A post as a phone's feed shows it: what is seen, and what sits behind "see more". Cut at a space, null when it all shows. */
export function foldLinkedIn(text: string): { shown: string; hidden: string } | null {
  const chars = [...text.trim()];
  if (chars.length <= LINKEDIN_FOLD) return null;
  const head = chars.slice(0, LINKEDIN_FOLD).join("");
  const space = /\s/.test(chars[LINKEDIN_FOLD]!) ? head.length : head.search(/\s\S*$/);
  const shown = space > 0 ? head.slice(0, space) : head;
  return { shown: shown.trimEnd(), hidden: chars.join("").slice(shown.length).trim() };
}

export type Fit = { id: Network; name: string; note: string; limit: number; used: number; over: number; parts: string[] | null };

export function measurePost(text: string): Fit[] {
  const trimmed = text.trim();
  return NETWORK_LIMITS.map(({ id, name, note, limit, measure, thread }) => {
    const used = measure(trimmed);
    const over = Math.max(0, used - limit);
    const parts = over && thread ? splitPost(trimmed, limit, measure) : null;
    return { id, name, note, limit, used, over, parts: parts && parts.length <= MAX_THREAD_PARTS ? parts : null };
  });
}
