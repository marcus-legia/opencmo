/**
 * What the founder's content plan asks for on a weekday (owner, 2026-12-23): "On Fridays, share a before and after." The
 * week plan gives that line a post of the day, in the founder's own words. Read by code, so it is always kept. Pure.
 */

import type { PostSlot } from "./week-schedule";

const NAMES = ["sun", "mon", "tues", "wednes", "thurs", "fri", "satur"];
const DAY = `(?:${NAMES.join("|")})days?`;
const DAYS = `${DAY}(?:(?:\\s*,\\s*|\\s*&\\s*|\\s+and\\s+|\\s*,\\s*and\\s+)${DAY})*`;
/** "On Fridays, …", "Every Monday and Thursday: …", "Friday: …". A bare day opens an ordinary sentence ("Sundays are quiet"). */
const FIRST = new RegExp(`^(?:(?:(?:on|every|each)\\s+)+${DAYS}\\s*[:,–—-]?|${DAYS}\\s*[:,–—-])\\s+`, "i");
/** "… on Fridays." */
const LAST = new RegExp(`\\s*,?\\s+(?:(?:on|every|each)\\s+)+${DAYS}[.!]?$`, "i");
/** A rule about when to post, or what not to, is no subject. News posts are gone since 2026-12-22. */
const NOT_A_SUBJECT = /\b(never|not|don'?t|no|avoid|skip|except|without|unless|news)\b|^(post|publish|write)\s+(at|once|twice|only|more|less|nothing|\d)|\b\d{1,2}(:\d\d)?\s*(am|pm)\b/i;
const PLACES: Record<string, RegExp> = { linkedin: /\blinkedin\b/i, threads: /\bthreads\b/i, facebook: /\bfacebook\b/i, x: /\b(?:on|for)\s+X\b/ };

/** A weekday line of the plan: its days (0 = Sunday), its subject, the channel it names, and `line`, as the founder wrote it. */
export type DayAsk = { days: number[]; idea: string; on: string | null; line: string };

/** The subject each line of the plan sets, with its weekdays and the channel it names, if any. */
export function dayAsks(plan: string): DayAsk[] {
  const out: DayAsk[] = [];
  let never = false;
  for (const raw of plan.split("\n")) {
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/\s+/g, " ").trim();
    // A heading opens a part of the plan; what is under "Never:" is not to be written.
    if (/:$/.test(line)) never = /^(never|avoid|don'?t|do not)\b/i.test(line);
    if (!line || never) continue;
    const named = line.match(FIRST)?.[0] ?? line.match(LAST)?.[0];
    if (!named) continue;
    const idea = line.replace(FIRST, "").replace(LAST, "").trim();
    if (idea.split(" ").length < 3 || NOT_A_SUBJECT.test(idea)) continue;
    const days = NAMES.flatMap((name, day) => (new RegExp(`\\b${name}days?\\b`, "i").test(named) ? [day] : []));
    out.push({ days, idea: (idea[0]!.toUpperCase() + idea.slice(1)).slice(0, 300), on: Object.keys(PLACES).find((p) => PLACES[p]!.test(line)) ?? null, line: raw });
  }
  return out;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdaysText = (days: readonly number[]): string => {
  // Monday first, as the calendar draws a week.
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => DAY_NAMES[day]!);
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};
/** "Every Friday", "Every Monday and Thursday". */
export const everyText = (days: readonly number[]): string => `Every ${weekdaysText(days)}`;

/** The line that asks for `idea` on `days`; null when the week plan would not read it as such, so it is never saved unread. */
export function dayLine(days: readonly number[], idea: string): string | null {
  const subject = idea.replace(/\s+/g, " ").replace(/[\s:]+$/, "").trim();
  if (!days.length || !subject) return null;
  const line = `${everyText(days)}: ${subject}`;
  const read = dayAsks(line)[0];
  return read && [...days].sort().join() === [...read.days].sort().join() ? line : null;
}

/** The open slots those lines take: the first of the day on the channel named, else the day's first. */
export function askedDays<S extends PostSlot>(plan: string, open: readonly S[], today: Date): { slot: S; idea: string }[] {
  const out: { slot: S; idea: string }[] = [];
  for (const ask of dayAsks(plan)) {
    for (const day of ask.days) {
      const slot = open.find((s) => (today.getUTCDay() + s.day_offset) % 7 === day && (!ask.on || s.targets.includes(ask.on)) && !out.some((o) => o.slot === s));
      if (slot) out.push({ slot, idea: ask.idea });
    }
  }
  return out;
}
