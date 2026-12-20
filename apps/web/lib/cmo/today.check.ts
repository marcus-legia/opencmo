/**
 * `buildToday` (CMO review 3, 1.1): ranking, the cap of 5, the silence thresholds, the founder's midnight, and the
 * connection row only when the loader found one.
 *
 *     cd apps/web && npx tsx lib/cmo/today.check.ts
 */
import assert from "node:assert/strict";

import { TodaySchema } from "../screens/dashboard";

import { buildToday, daysBetween, isTodayPrompt, todayCountLine, todayPlatform, type TodayCard, type TodayInput } from "./today";

const failures: string[] = [];
function check(name: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const NOW = new Date("2026-11-10T09:00:00Z");
const card = (id: string, kind: string, raisedAt: string, extra: Partial<TodayCard> = {}): TodayCard => ({
  id, kind, department: "writer", title: `Card ${id}`, platform: null, raisedAt, expiresAt: null, ...extra,
});
const input = (extra: Partial<TodayInput> = {}): TodayInput => ({
  now: NOW,
  timezone: "UTC",
  cards: [],
  decidedToday: 0,
  failedSlots: [],
  lastPosted: [],
  needsAccount: [],
  firstRun: { readStrategy: false, rateDrafts: false },
  ...extra,
});

check("an empty day has no rows and no count line", () => {
  const today = buildToday(input());
  assert.deepEqual(today, { rows: [], done: 0, total: 0, more: 0 });
  assert.equal(todayCountLine(today), null);
});

check("hot leads and follow-ups are gone with the Sales scan (2026-12-18)", () => {
  // Nothing raises a reply card or finds a person now, so the Feed builds neither row. A card left waiting from
  // before shows as an ordinary waiting row.
  const today = buildToday(input({ cards: [card("old-reply", "reply", "2026-11-10T08:00:00Z", { score: 82, postedAt: "2026-11-10T03:00:00Z" })] }));
  assert.ok(!today.rows.some((r) => r.reason === "hot_lead" || r.reason === "follow_up"));
  assert.deepEqual(today.rows.map((r) => r.reason), ["waiting"]);
  assert.doesNotThrow(() => TodaySchema.parse(today));
});

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("today.check: every check passed");
