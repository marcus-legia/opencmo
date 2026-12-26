/**
 * Cold outreach spec 06, the pure part: what counts as a "no", an auto-reply, an unsubscribe; the follow-ups; the
 * Replies tab's filters. Run: npx tsx lib/outreach/replies.check.ts
 */
import assert from "node:assert/strict";

import {
  answerBlanks,
  backText,
  dayAfter,
  addressOf,
  classifyReply,
  filterConversations,
  followUpText,
  gmailThreadUrl,
  greetingName,
  headerMap,
  isUnsubscribeSubject,
  replyCounts,
  replyTab,
  waitingLine,
  type Conversation,
} from "./replies";

const reply = (
  text: string,
  subject = "Re: Hello",
  headers: Record<string, string> = {},
) => classifyReply({ subject, text, headers });

// A plain no, however it is written.
for (const no of [
  "no",
  "No.",
  "NO!",
  "no thanks",
  "No, thank you.",
  "Not interested",
  "unsubscribe",
  "Please remove me",
  "Don't email me",
  "do not email me",
  "Stop",
  "No thanks, please remove me.",
  "Hi, not interested. Thanks!",
  "Sorry, we're not interested.",
  "Please remove me from your list",
  "No thanks\nPlease take me off your list",
  "No thanks\n\nSent from my iPhone",
  "no\n-- \nAna Lee\nCEO, Acme",
]) {
  assert.equal(reply(no), "no", `"${no}" is a no`);
}
// Anything longer or unclear is a real reply: better one more email to read than a customer blocked by mistake.
for (const real of [
  "No problem, tell me more",
  "not now, maybe Q2",
  "No thanks, but my partner might be. Write to her?",
  "Yes please",
  "How much is it?",
  "no thanks ana",
  "No, how much is it?",
  "Thanks, no rush",
  "Hi, thanks!",
  "",
  "Stop by our booth next week!",
]) {
  assert.equal(reply(real), "reply", `"${real}" is a reply`);
}
// Quoted lines are never the reply's own words.
assert.equal(reply("> no\nTell me more"), "reply");

// Auto-replies, by header or by subject.
assert.equal(reply("I am away", "Automatic reply: Hello"), "auto");
assert.equal(reply("Away", "Out of office"), "auto");
assert.equal(
  reply("no", "Re: Hello", { "auto-submitted": "auto-replied" }),
  "auto",
);
assert.equal(reply("Thanks", "Re: Hello", { "auto-submitted": "no" }), "reply");
assert.equal(reply("x", "Re: Hello", { precedence: "bulk" }), "auto");
assert.equal(reply("x", "Re: Hello", { "x-autoreply": "yes" }), "auto");
assert.deepEqual(
  headerMap([{ name: "Auto-Submitted", value: "auto-replied" }]),
  { "auto-submitted": "auto-replied" },
);
assert.deepEqual(headerMap({ Precedence: "bulk", Bad: 3 }), {
  precedence: "bulk",
});

assert.equal(isUnsubscribeSubject("unsubscribe"), true);
assert.equal(isUnsubscribeSubject("  Unsubscribe "), true);
assert.equal(isUnsubscribeSubject("Re: unsubscribe me from the call"), false);
assert.equal(isUnsubscribeSubject(null), false);

assert.equal(addressOf("Ana Lee <Ana@Acme.com>"), "ana@acme.com");
assert.equal(addressOf({ email: "Bo@X.io", name: "Bo" }), "bo@x.io");
assert.equal(addressOf("nobody"), null);
assert.equal(addressOf(null), null);
// A display name cannot pass for the sender: quoted text and comments are dropped, two addresses is no sender.
assert.equal(addressOf('"<boss@acme.com>" <eve@evil.test>'), "eve@evil.test");
assert.equal(addressOf("eve@evil.test (boss@acme.com)"), "eve@evil.test");
assert.equal(addressOf("boss@acme.com <eve@evil.test>"), "eve@evil.test");
assert.equal(addressOf("<a@x.test> <b@y.test>"), null);
assert.equal(addressOf("Bo <bo@x.test>, Al <al@y.test>"), null);

// Follow-ups greet by first name only when it looks like one.
assert.equal(greetingName("Ana Lee"), "Ana");
assert.equal(greetingName(null), "there");
assert.equal(greetingName("<script>"), "there");
assert.match(followUpText(1, "Ana"), /^Hi Ana, just bringing this back/);
assert.match(followUpText(2, null), /^Hi there, last note from me/);

assert.equal(
  gmailThreadUrl("me@gmail.com", "18f2c0a9"),
  "https://mail.google.com/mail/?authuser=me%40gmail.com#all/18f2c0a9",
);

// The Replies tab.
const now = new Date("2026-12-24T12:00:00Z");
const base: Conversation = {
  id: "c1",
  name: "One",
  site: "one.test",
  personName: null,
  email: "hi@one.test",
  state: "sent",
  followups: 0,
  nextFollowupAt: "2026-12-27T12:00:00Z",
  followUpDraft: null,
  returnAt: null,
  subject: "Hello",
  threadId: "th-1",
  messages: [],
  reply: null,
  worth: null,
  updatedAt: "2026-12-24T10:00:00Z",
};
const list: Conversation[] = [
  base,
  {
    ...base,
    id: "c2",
    nextFollowupAt: "2026-12-24T11:00:00Z",
    updatedAt: "2026-12-24T11:00:00Z",
  },
  { ...base, id: "c3", state: "replied", nextFollowupAt: null },
  { ...base, id: "c4", state: "declined" },
  {
    ...base,
    id: "c5",
    state: "sent",
    followups: 2,
    nextFollowupAt: "2026-12-20T00:00:00Z",
  },
];
assert.equal(replyTab(list[0], now), "waiting");
assert.equal(replyTab(list[1], now), "follow_ups");
assert.equal(replyTab(list[2], now), "replies");
assert.equal(replyTab(list[3], now), "closed");
assert.equal(
  replyTab(list[4], now),
  "waiting",
  "after two follow-ups nothing more is due",
);
assert.deepEqual(replyCounts(list, now), {
  replies: 1,
  follow_ups: 1,
  waiting: 2,
  later: 0,
  closed: 1,
});
assert.deepEqual(
  filterConversations(list, "waiting", now).map((r) => [r.n, r.c.id]),
  [
    [1, "c1"],
    [2, "c5"],
  ],
);
assert.equal(waitingLine(list[0]), "Follow-up 1 on Dec 27.");
assert.match(waitingLine(list[4]), /^Both follow-ups sent/);

// Answered: it is their turn, until they write again.
const talk: Conversation = {
  ...base,
  state: "replied",
  nextFollowupAt: null,
  followUpDraft: null,
  reply: { id: "r1", from: "hi@one.test", body: "How much?", receivedAt: "2026-12-24T09:00:00Z", draft: null, writing: false, },
  messages: [
    { kind: "answer", body: "$69", at: "2026-12-24T10:00:00Z", sentAt: "2026-12-24T10:00:05Z", sending: false, unconfirmed: false },
  ],
};
assert.equal(replyTab(talk, now), "waiting");
assert.match(waitingLine(talk), /^You answered/);
assert.equal(
  replyTab({ ...talk, reply: { ...talk.reply!, receivedAt: "2026-12-24T11:00:00Z" } }, now),
  "replies",
);

// Not now: out of the way until the day, then back on top.
const later: Conversation = { ...talk, state: "not_now", returnAt: "2027-01-24T01:00:00Z" };
assert.equal(replyTab(later, now), "later");
assert.equal(replyTab(later, new Date("2027-01-24T02:00:00Z")), "replies");
assert.equal(replyTab({ ...talk, state: "won" }, now), "closed");
assert.match(backText("Ana Lee"), /^Hi Ana, you said/);
assert.equal(dayAfter(30, new Date(2026, 11, 25)), "2027-01-24");

// Blanks in a drafted answer: found where they are, and only Ferreto's own form.
const blanky = "It is [add your price], from [Add a date]. [plus tax]";
assert.deepEqual(answerBlanks(blanky).map((b) => [b.what, blanky.slice(b.start, b.end)]), [
  ["your price", "[add your price]"],
  ["a date", "[Add a date]"],
]);
assert.deepEqual(answerBlanks("Nothing to fill in."), []);

console.log("replies.check: ok");
