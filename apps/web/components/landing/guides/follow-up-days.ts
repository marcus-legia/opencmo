/** Sunday is 0, as in `Date.getDay()`. */
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** The day `after` days later, moved to Monday when it falls on a weekend, and how many days that really is. */
export function followUpDay(sentOn: number, after: number): { day: string; after: number } {
  const day = (sentOn + after) % 7;
  const wait = day === 6 ? 2 : day === 0 ? 1 : 0;
  return { day: DAYS[(day + wait) % 7]!, after: after + wait };
}
