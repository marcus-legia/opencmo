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

/** The subject each line of the plan sets, with its weekdays (0 = Sunday) and the channel it names, if any. */
export function dayAsks(plan: string): { days: number[]; idea: string; on: string | null }[] {
  const out: { days: number[]; idea: string; on: string | null }[] = [];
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
    out.push({ days, idea: (idea[0]!.toUpperCase() + idea.slice(1)).slice(0, 300), on: Object.keys(PLACES).find((p) => PLACES[p]!.test(line)) ?? null });
  }
  return out;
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
