/**
 * Picking another first line on a post card.
 *
 *     cd apps/web && npx tsx lib/screens/first-line.check.ts
 */
import assert from "node:assert/strict";

import { firstLineOf, sameBody, swapFirstLine } from "./first-line";

const a = "First opening.\n\nThe body.\n\nThe end.";
const b = "Second opening.\n\nThe body.\n\nThe end.";

assert.equal(firstLineOf("\n  First opening. \n\nThe body."), "First opening.");
assert.equal(sameBody([a, b]), true, "only the first line differs");
assert.equal(sameBody([a, "Another take.\n\nAnother body."]), false, "an older card's versions are different posts");
assert.equal(sameBody(["One line.", "Another line."]), true, "a post of one line is all first line");

assert.equal(swapFirstLine(a, a, b), b, "an untouched draft becomes the version picked");
assert.equal(swapFirstLine("First opening.\n\nThe body, in my words.", a, b), "Second opening.\n\nThe body, in my words.",
  "the founder's edit of the rest is kept");
assert.equal(swapFirstLine("My own opening.\n\nThe body.\n\nThe end.", a, b), b, "their own first line is what they are replacing");
assert.equal(swapFirstLine("\n\nFirst opening.\n\nMine.", a, b), "Second opening.\n\nMine.", "blank lines above do not count");
assert.equal(swapFirstLine("", a, b), b, "an emptied draft gets the whole version back");
const other = "Another take.\n\nAnother body.";
assert.equal(swapFirstLine("First opening.\n\nMine.", a, other), other, "a version with another body replaces the draft");

console.log("first-line.check: ok");
