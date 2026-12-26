/**
 * What waits in the Email agent, worded for the Feed and the emails (2026-12-25).
 *
 *     cd apps/web && npx tsx lib/outreach/todo.check.ts
 */
import assert from "node:assert/strict";

import { EMPTY_TODO, readTodo, todoIsNews, todoLines } from "./todo";

const ana = { id: "1", name: "One Studio", person: "Ana Lee", kind: "reply", replyId: "r1", text: "Sounds good.\n\nWhat does it cost?", at: null };
assert.deepEqual(todoLines(EMPTY_TODO), []);
assert.equal(todoIsNews(EMPTY_TODO), false);
assert.deepEqual(readTodo({ replies: "3", ready: -1, people: [null, { name: "no id" }] }), EMPTY_TODO, "anything odd is nothing");

const one = todoLines(readTodo({ replies: 1, ready: 12, people: [ana] }));
assert.equal(one[0].title, "Ana Lee, One Studio wrote back");
assert.equal(one[0].detail, "“Sounds good. What does it cost?”");
assert.equal(one[1].title, "12 first emails are ready to send");

const many = todoLines(readTodo({ replies: 4, back: 1, followUps: 1, people: [ana, { ...ana, id: "2", person: null, name: "Two" }, { ...ana, id: "3", kind: "back" }] }));
assert.deepEqual(many.map((l) => l.id), ["replies", "back", "follow_ups"]);
assert.equal(many[0].title, "4 people wrote back");
assert.equal(many[0].detail, "Ana Lee, Two and 2 more");
assert.equal(many[1].title, "Time to write to Ana Lee, One Studio again");
assert.equal(many[2].title, "1 follow-up is ready to send");
assert.ok(todoLines(readTodo({ replies: 1, people: [{ ...ana, text: "x".repeat(300) }] }))[0].detail!.length < 170);

assert.equal(todoIsNews(readTodo({ ready: 5 })), false, "yesterday's unsent emails are not news");
assert.equal(todoIsNews(readTodo({ ready: 5, fresh: 2 })), true);
console.log("outreach todo: ok");
