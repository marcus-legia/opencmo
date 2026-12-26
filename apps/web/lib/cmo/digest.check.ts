/**
 * The morning email (2026-12-26): people who wrote back first, with their words and the one button; then the first
 * emails that are ready, by name; then follow-ups; then posts. Empty when nobody wrote back, no email was written since
 * the last one and no post is due today. Links only open things.
 *
 *     cd apps/web && npx tsx lib/cmo/digest.check.ts
 */
import assert from "node:assert/strict";

import { readTodo } from "../outreach/todo";
import { buildDigest, digestScheduleLabel, type DigestInput } from "./digest";

const failures: string[] = [];
function check(name: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const NONE = { waiting: 0, firstId: null, nextAt: null, autopilot: false, platform: null };
const base: DigestInput = {
  appUrl: "https://ferreto.io/",
  dateLabel: "Tuesday 10 Nov",
  timezone: "UTC",
  now: new Date("2026-11-10T07:00:00Z"),
  posts: NONE,
  schedule: digestScheduleLabel("weekdays", 8),
  unsubscribeUrl: "https://ferreto.io/unsubscribe?token=t",
  waiting: [],
  wentOut: [{ title: "Old post", where: "X" }],
  stuck: [{ title: "A failed job", department: "sales", reason: "Over budget." }],
};
const reply = (i: number, extra = {}) => ({ id: `p${i}`, name: `Studio ${i}`, person: `Ana ${i}`, kind: "reply", replyId: `r${i}`, text: `What does it cost? (${i})`, ...extra });
const drafts = [{ name: "One", subject: "About One" }, { name: "Two", subject: "About Two" }, { name: "Three", subject: "About Three" }];
const links = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href!);

check("someone wrote back: they are the subject, their words the preview, and Answer the one button", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ replies: 1, ready: 5, fresh: 5, people: [reply(1)], drafts }) });
  assert.equal(d.subject, "Ana 1, Studio 1 wrote back");
  assert.equal(d.preview, "“What does it cost? (1)”");
  assert.ok(d.text.indexOf("What does it cost?") < d.text.indexOf("5 FIRST EMAILS ARE READY TO SEND"), d.text);
  assert.ok(d.text.includes("- One: About One") && d.text.includes("and 2 more"));
  assert.ok(d.html.includes(">Answer</a>") && links(d.html).includes("https://ferreto.io/app/agents/email/replies"));
  assert.equal(d.empty, false);
  assert.deepEqual(d.summary, { replies: 1, emails: 5, followUps: 0, posts: 0 });
});

check("many wrote back: at most three with their words, the rest counted", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ replies: 5, people: [1, 2, 3, 4, 5].map((i) => reply(i)) }) });
  assert.equal(d.subject, "5 people wrote back");
  assert.ok(d.html.includes("cost? (3)") && !d.html.includes("cost? (4)") && d.html.includes("and 2 more"));
});

check("only emails to read: named, and the button opens them", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ ready: 4, fresh: 4, drafts }) });
  assert.equal(d.subject, "4 first emails are ready to send");
  assert.equal(d.preview, "For One, Two, Three and more");
  assert.ok(d.html.includes("Read the 4 emails") && d.html.includes("About Two"));
  assert.equal(buildDigest({ ...base, outreach: readTodo({ ready: 4, fresh: 0, drafts }) }).empty, true, "yesterday's unsent emails are not news");
});

check("someone who said not now is back on their day", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ back: 1, people: [reply(1, { kind: "back" })] }) });
  assert.equal(d.subject, "Time to write to Ana 1, Studio 1 again");
  assert.ok(d.html.includes(">Write</a>") && !d.empty);
});

check("posts: how many, the next deadline, each a link; a post due today is not empty", () => {
  const posts = { waiting: 4, firstId: "p1", nextAt: "2026-11-10T14:00:00Z", autopilot: false, platform: null, list: [{ id: "p1", title: "First post", platform: "X" }] };
  const d = buildDigest({ ...base, posts });
  assert.equal(d.subject, "4 posts wait for you");
  assert.ok(d.text.includes("4 posts wait for you. The next one needs your OK by 14:00.\n- X: First post\nhttps://ferreto.io/app/inbox/p1"), d.text);
  assert.ok(d.html.includes(">Review your posts</a>"));
  assert.equal(d.empty, false);
  const later = buildDigest({ ...base, posts: { ...posts, nextAt: "2026-11-12T14:00:00Z" } });
  assert.ok(later.text.includes("needs your OK by Thu 14:00"));
  assert.equal(later.empty, true, "nothing due today: not sent");
});

check("autopilot: the line says when it goes out on its own, in their time", () => {
  const d = buildDigest({ ...base, timezone: "Asia/Ho_Chi_Minh", posts: { waiting: 1, firstId: "p1", nextAt: "2026-11-10T07:00:00Z", autopilot: true, platform: "X" } });
  assert.ok(d.text.includes("1 post waits for you. The X post goes out at 14:00 unless you edit or skip it."), d.text);
});

check("the footer, and nothing about our job log", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ replies: 1, people: [reply(1)] }) });
  assert.ok(!/Went out|Stuck|Old post|failed job/.test(d.text + d.html));
  assert.ok(d.text.includes("You get this email every weekday at 08:00, when there is something new."));
  assert.ok(d.text.includes("Change when it comes: https://ferreto.io/app/settings#notifications"));
  assert.ok(d.text.includes("Stop these emails: https://ferreto.io/unsubscribe?token=t"));
  assert.equal(buildDigest(base).empty, true);
});

check("a stranger's words are escaped; no link decides anything", () => {
  const d = buildDigest({ ...base, outreach: readTodo({ replies: 1, ready: 1, fresh: 1, people: [reply(1, { name: "<script>x</script>", text: "a <b> & c" })], drafts: [{ name: "<img>", subject: "<s>" }] }) });
  assert.ok(!/<script>|<img>|<s>/.test(d.html) && d.html.includes("&lt;script&gt;") && d.html.includes("a &lt;b&gt; &amp; c"));
  assert.ok(!links(d.html).some((href) => /approve|decide|send/i.test(href)));
});

check("schedule labels", () => {
  assert.equal(digestScheduleLabel("weekdays", 8), "every weekday at 08:00");
  assert.equal(digestScheduleLabel("monday", 9), "every Monday at 09:00");
  assert.equal(digestScheduleLabel("daily", 7), "every morning at 07:00");
});

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("digest.check: every check passed");
