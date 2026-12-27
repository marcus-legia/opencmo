import assert from "node:assert/strict";

import { addedText, bookLine, entryText, nextStep, readAdded, readBook, readBookPerson, readPasted, STAGES, stageText, type BookPerson } from "./book";

const raw = { id: "p1", name: "Bakery", site: "bakery.test", person: null, email: "a@bakery.test", stage: "answer", said: "What does\nit cost?", added: true, won_cents: 5, won_currency: "USD" };

// The database's answer, made safe.
assert.deepEqual(readBook(null), { open: false, people: [], total: 0, counts: { todo: 0, open: 0, won: 0, closed: 0, all: 0 }, searching: false });
const book = readBook({ open: true, people: [raw, { id: "x" }, { ...raw, stage: "new_stage" }], total: 3, counts: { todo: 1, all: 3 }, searching: true });
assert.equal(book.people.length, 1, "a row it cannot read is left out");
const p = book.people[0]!;
assert.deepEqual(p.worth, { currency: "USD", cents: 5 });
assert.equal(readBookPerson(null), null);
const one = readBookPerson({ ...raw, draft: { subject: "Hi", body: "" }, history: [{ at: "2027-01-01", by: "them", kind: "reply", text: "x" }, { by: "them" }, { at: "2027-01-01", by: "root" }] })!;
assert.equal(one.draft, null, "half a draft is no draft");
assert.equal(one.history.length, 1);

// Every stage has words, and only the founder's turn has a button.
for (const stage of STAGES) assert.ok(stageText({ stage, nextOn: null }).length > 3, stage);
assert.deepEqual(STAGES.filter((stage) => nextStep({ id: "p", stage })), ["answer", "back", "follow_up", "ready"]);
assert.equal(stageText({ stage: "later", nextOn: "2027-03-24T08:00:00Z" }, "UTC"), "Write again on Mar 24");
assert.equal(nextStep({ id: "p", stage: "follow_up" })!.href, "/app/agents/email/replies?tab=follow_ups&person=p");

// The line under a name.
assert.equal(bookLine(p), "“What does it cost?”");
assert.equal(bookLine({ ...p, stage: "ready", subject: "Your menu" }), "Your menu");
assert.equal(bookLine({ ...p, stage: "sent", said: null, why: null, about: null, note: null } as BookPerson), "a@bakery.test");
assert.equal(entryText({ kind: "something_new" }), "Email");

// What a founder pastes.
assert.deepEqual(readPasted("https://www.acme.com/about\nana@plumber.test\n\nacme.com ana@acme.com"), [
  { website: "https://www.acme.com/about" }, { email: "ana@plumber.test" }, { website: "acme.com", email: "ana@acme.com" }]);
assert.deepEqual(readPasted("a.com, b.com, c.com"), [{ website: "a.com" }, { website: "b.com" }, { website: "c.com" }]);
assert.deepEqual(readPasted("Ana Lee <Ana@Acme.com>"), [{ email: "ana@acme.com" }], "a name copied from a mail app");
assert.deepEqual(readPasted("just some words. And more"), []);
assert.deepEqual(readPasted("a.com\na.com"), [{ website: "a.com" }], "once each");

const added = readAdded({ added: 1, task: "t", people: [{ input: "a.com", status: "added", site: "a.com", id: "1" }, { input: "x", status: "??" }] });
assert.equal(added.people[1]!.status, "invalid");
assert.match(addedText({ status: "needs_website" }), /website/);
console.log("outreach book: ok");
