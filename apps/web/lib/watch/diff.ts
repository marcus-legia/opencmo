/**
 * What changed on a watched page, line by line (from the prototype in the internal repo). The rules that keep it from
 * crying wolf: the first reading is only where it starts; a line is gone after two good readings at least three days
 * apart; a line that was here before and comes back is not news. Pure; `page.check.ts` runs it.
 */

import { cut } from "./page";

/** `m`: the day a line went missing. `g`: told as gone. */
export type Line = { t: string; m?: string; g?: boolean };
export type ChangeKind = "price" | "added" | "removed" | "rewritten";
export type Change = { kind: ChangeKind; text: string };

const GONE_AFTER_MS = 70 * 3_600_000;
const MAX_CHANGES = 12;
/** Lines remembered at most; the ones long gone are forgotten first. */
const MAX_KEPT = 2000;
const PRICE = /(?:[$€£]\s?\d|\d[\d.,]*\s?(?:[$€£]|usd|eur|gbp)\b)/i;
/** A line of numbers, dates or counters changes by itself and says nothing. */
const SMALL = (text: string) => text.replace(/[^\p{L}]/gu, "").length < 4 && !PRICE.test(text);

export function compare(known: Line[], shown: string[], baseline: boolean, now: Date): { lines: Line[]; changes: Change[] } {
  const here = new Set(shown);
  const before = new Map(known.map((l) => [l.t, l]));
  const added = shown.filter((t) => !before.has(t));
  const removed: string[] = [];
  const lines: Line[] = known.map((l) => {
    if (here.has(l.t)) return { t: l.t };
    if (l.g) return l;
    if (!l.m) return { t: l.t, m: now.toISOString() };
    if (now.getTime() - Date.parse(l.m) < GONE_AFTER_MS) return l;
    removed.push(l.t);
    return { ...l, g: true };
  });
  lines.push(...added.map((t) => ({ t })));
  const kept = lines.length > MAX_KEPT ? [...lines.filter((l) => !l.g), ...lines.filter((l) => l.g).slice(-200)].slice(0, MAX_KEPT) : lines;
  if (baseline) return { lines: kept, changes: [] };

  const news: Change[] = [
    ...added.map((text) => ({ kind: (PRICE.test(text) ? "price" : "added") as ChangeKind, text })),
    ...removed.map((text) => ({ kind: "removed" as const, text })),
  ].filter((c) => !SMALL(c.text));
  const prices = news.filter((c) => c.kind === "price");
  if (added.length > 25 && added.length > shown.length / 2) {
    return { lines: kept, changes: [{ kind: "rewritten", text: cut(`Most of the page is new. It now starts: ${shown.slice(0, 5).join(" / ")}`, 400) }, ...prices.slice(0, 5)] };
  }
  return { lines: kept, changes: [...prices, ...news.filter((c) => c.kind !== "price")].slice(0, MAX_CHANGES) };
}
