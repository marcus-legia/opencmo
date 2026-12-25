/**
 * The hard paywall's gate and what it lets out (owner, 2026-11-30).
 *
 *     cd apps/web && npx tsx lib/paywall.check.ts
 */
import assert from "node:assert/strict";

import { accessGate, painQuote, shapeEmail, shapePaywall, teaser, tourAllows, TEASER_CHARS } from "./paywall";

// The gate: a plan or a positive balance opens the app; otherwise the tour, then the paywall.
assert.equal(accessGate({ plan: "starter", credits: 0, setupDoneAt: null }), null);
assert.equal(accessGate({ plan: "creator", credits: null, setupDoneAt: null }), null);
assert.equal(accessGate({ plan: "free", credits: 5, setupDoneAt: "2026-11-30T00:00:00Z" }), null, "a pack's balance counts like cmo_paid");
assert.equal(accessGate({ plan: "free", credits: 0, setupDoneAt: null }), "tour");
assert.equal(accessGate({ plan: null, credits: null, setupDoneAt: null }), "tour");
assert.equal(accessGate({ plan: "free", credits: 0, setupDoneAt: "2026-11-30T00:00:00Z" }), "paywall");
assert.equal(accessGate({ plan: "free", credits: -3, setupDoneAt: "2026-11-30T00:00:00Z" }), "paywall");

assert.equal(tourAllows("/app/setup"), true);
assert.equal(tourAllows("/app/setup/x"), true);
assert.equal(tourAllows("/app/setupx"), false);
assert.equal(tourAllows("/app"), false);

// The quote is the Pain part's evidence, never the title.
assert.equal(painQuote([{ label: "Fit", evidence: "no" }, { label: "Pain", evidence: "  I chase invoices  " }]), "I chase invoices");
assert.equal(painQuote([{ label: "Pain", evidence: "“Only one stuck”" }]), "Only one stuck");
assert.equal(painQuote([{ label: "Fit", evidence: "no" }]), "");
assert.equal(painQuote(null), "");

// A locked post gives away at most its first line, cut short on a word.
const long = "word ".repeat(40).trim();
const cut = teaser(`${long}\nsecond line`);
assert.ok(cut.length <= TEASER_CHARS + 1, cut);
assert.ok(cut.endsWith("…"));
assert.ok(!cut.includes("second line"));
assert.equal(teaser("\n\nShort first line\nmore"), "Short first line");

const opp = (id: string, title: string) => ({ id, platform: "reddit", community: "SaaS", title, score_parts: [{ label: "Pain", evidence: `quote ${id}` }] });
const data = shapePaywall({
  scanStatus: "done",
  opportunities: [opp("1", "one"), opp("2", "two"), opp("3", "three secret")],
  summaries: new Map([["1", "summary one"]]),
  posts: [
    { platform: "X", body: { text: "First post whole." } },
    { platform: "LinkedIn", body: { text: "Second post first line\nsecret body" } },
    { platform: "Threads", body: {} },
  ],
});
assert.equal(data.scan, "done");
assert.equal(data.people.total, 3);
assert.deepEqual(
  data.people.shown.map((p) => [p.summary, p.quote]),
  [
    ["summary one", "quote 1"],
    ["two", "quote 2"],
  ],
);
assert.ok(!JSON.stringify(data).includes("secret"), "nothing locked leaves the server");
assert.deepEqual(
  data.posts.map((p) => [p.text, p.locked]),
  [
    ["First post whole.", false],
    ["Second post first line", true],
  ],
);

assert.equal(shapePaywall({ scanStatus: "running", opportunities: [], summaries: new Map(), posts: [] }).scan, "running");
assert.equal(shapePaywall({ scanStatus: "queued", opportunities: [], summaries: new Map(), posts: [] }).scan, "running");
assert.equal(shapePaywall({ scanStatus: null, opportunities: [], summaries: new Map(), posts: [] }).scan, "none");

assert.equal(shapePaywall({ scanStatus: "done", opportunities: [opp("1", "x")], total: 80, summaries: new Map(), posts: [] }).people.total, 80, "the count, not the capped rows");

// The Email agent's free look: nothing found leaves no box; what is not shown in full is one line, no name.
assert.equal(shapeEmail(null), null);
assert.equal(shapeEmail({ running: false, total: 0, shown: null, locked: [] }), null);
assert.deepEqual(shapeEmail({ running: true, total: 0, shown: null, locked: [] }), { running: true, total: 0, shown: null, locked: [] });
const look = shapeEmail({ running: false, total: 3, shown: { name: "One", about: "Cleans offices.", why: null, subject: "Hi", body: "Hello" }, locked: ["Runs a gym.", null] })!;
assert.equal(look.total, 3);
assert.deepEqual(look.locked, ["Runs a gym."]);

console.log("paywall: ok");
