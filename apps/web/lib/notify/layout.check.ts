/**
 * Every email to a founder uses one layout (2026-12-01): a whole document with a preheader, everything escaped, inline
 * styles only (Gmail drops <style>), a PNG logo, and a table-cell button Outlook draws.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/notify/layout.check.ts
 */
import assert from "node:assert/strict";

import { buildDigest, digestScheduleLabel } from "../cmo/digest";
import { buildWeekly } from "../cmo/weekly-report";
import { button, emailLayout, item } from "./layout";
import { slopIssues } from "../cmo/slop";
import { trialReminder } from "./trial-reminder";
import { welcomeEmail } from "./welcome";

const html = emailLayout({ preview: "Pre <x>", eyebrow: "E", title: "T & <b>", body: item({ meta: "m", title: "<i>", href: "https://a.test/?a=1&b=2", first: true }) + button("https://a.test", "Go"), footer: ["F <f>"], links: [{ href: "https://a.test/s", label: "S" }] });
assert.ok(html.startsWith("<!doctype html>") && html.endsWith("</html>"), "a whole document");
assert.ok(html.includes("Pre &lt;x&gt;") && html.includes("T &amp; &lt;b&gt;") && html.includes("&lt;i&gt;") && html.includes("F &lt;f&gt;"), "text is escaped");
assert.ok(html.includes('href="https://a.test/?a=1&amp;b=2"'), "hrefs are escaped");
assert.ok(!/<style|<script|\.svg/.test(html), "inline styles, no script, no SVG");
assert.ok(/bgcolor="#d23d16"/.test(html), "the button is a table cell with a bgcolor");
assert.ok(!/—/.test(html), "no em dashes");

const digest = buildDigest({ appUrl: "https://ferreto.io", dateLabel: "d", timezone: "UTC", now: new Date("2026-12-01T07:00:00Z"), people: [{ approvalId: "c1", title: "t", source: "r/SaaS", score: 90, quote: "q", isNew: true }], followUps: [], posts: { waiting: 0, firstId: null, nextAt: null, autopilot: false, platform: null }, schedule: digestScheduleLabel("weekdays", 8), waiting: [], wentOut: [], stuck: [] });
const weekly = buildWeekly({ appUrl: "https://ferreto.io", dateLabel: "d", schedule: "s", total: { found: 1, replied: 1, answeredBack: 0, signedUp: 0 }, bySource: [], topTheme: null, posts: [] });
const trial = trialReminder({ endsAt: new Date("2026-12-04T00:00:00Z"), priceCents: 14700, interval: "quarter", appUrl: "https://ferreto.io" });
const welcome = welcomeEmail({ appUrl: "https://ferreto.io/" });
assert.ok(welcome.html.includes('href="https://ferreto.io/app"') && welcome.text.includes("https://ferreto.io/app"), "the welcome links into the app");
assert.ok(welcome.text.includes("Nothing goes out unless you send it"), "the welcome says nothing goes out on its own");
assert.deepEqual(slopIssues(welcome.text), [], "the welcome passes NO_AI_SLOP");
for (const [name, mail] of [["welcome", welcome.html], ["digest", digest.html], ["weekly", weekly.html], ["trial", trial.html]] as const) {
  assert.ok(mail.startsWith("<!doctype html>") && mail.includes("https://ferreto.io/icon-192.png"), `${name} uses the layout`);
}

console.log("layout.check: every email uses the one layout");
