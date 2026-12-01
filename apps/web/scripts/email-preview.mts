/**
 * Writes every email Ferreto sends a founder, filled with sample data, as HTML files to look at in a browser or a
 * mail client. Nothing is sent.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx scripts/email-preview.mts <out-dir>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildDigest, digestScheduleLabel } from "../lib/cmo/digest";
import { buildWeekly } from "../lib/cmo/weekly-report";
import { trialReminder } from "../lib/notify/trial-reminder";
import { welcomeEmail } from "../lib/notify/welcome";

const out = process.argv[2] ?? "email-preview";
mkdirSync(out, { recursive: true });
const appUrl = "https://ferreto.io";

const digest = buildDigest({
  appUrl,
  dateLabel: "Tuesday 1 December",
  timezone: "UTC",
  now: new Date("2026-12-01T07:00:00Z"),
  people: [
    { approvalId: "c1", title: "Built the app, no idea where the first 100 users are", source: "r/SaaS", score: 91, quote: "I built the thing and now I have no idea where the people who need it actually hang out.", isNew: true },
    { approvalId: "c2", title: "Ask HN: How did you find your first B2B customers?", source: "Hacker News", score: 84, quote: "Cold email went nowhere. Did anyone get early customers from forums?", isNew: true },
    { approvalId: "c3", title: "Posts get views, nobody signs up", source: "r/startups", score: 72, quote: null, isNew: false },
  ],
  followUps: [{ title: "Looking for a tool to find leads on Reddit", source: "r/indiehackers", replies: 2, url: "https://www.reddit.com/r/indiehackers/" }],
  posts: { waiting: 2, firstId: "p1", nextAt: "2026-12-01T14:00:00Z", autopilot: false, platform: "X" },
  schedule: digestScheduleLabel("weekdays", 8),
  unsubscribeUrl: `${appUrl}/unsubscribe?token=sample`,
  waiting: [],
  wentOut: [],
  stuck: [],
});

const weekly = buildWeekly({
  appUrl,
  dateLabel: "Monday 30 November",
  schedule: digestScheduleLabel("weekdays", 8),
  total: { found: 23, replied: 9, answeredBack: 4, signedUp: 1 },
  bySource: [
    { platform: "reddit", found: 14, replied: 6, answeredBack: 3, signedUp: 1 },
    { platform: "hn", found: 6, replied: 2, answeredBack: 1, signedUp: 0 },
    { platform: "threads", found: 3, replied: 1, answeredBack: 0, signedUp: 0 },
  ],
  topTheme: { name: "Finding the first customers", count: 8 },
  posts: [
    { title: "Covera went from zero to $641K in four months on insurance quotes", where: "X" },
    { title: "Views without signups: what founders in r/SaaS are trying", where: "X" },
  ],
  unsubscribeUrl: `${appUrl}/unsubscribe?token=sample`,
} as Parameters<typeof buildWeekly>[0]);

const trial = trialReminder({ endsAt: new Date("2026-12-04T09:00:00Z"), priceCents: 14700, interval: "quarter", appUrl });

const welcome = welcomeEmail({ appUrl });

for (const [name, mail] of [["welcome", welcome], ["digest", digest], ["weekly", weekly], ["trial", trial]] as const) {
  writeFileSync(join(out, `${name}.html`), mail.html);
  console.log(`${name}: ${mail.subject} → ${join(out, `${name}.html`)}`);
}
