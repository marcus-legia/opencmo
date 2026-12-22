/**
 * Whether a line comes from the text it cites (owner, 2026-12-22: the plan may not use what the model already knows).
 *
 *   npx tsx lib/cmo/grounded.check.ts
 */
import assert from "node:assert/strict";

import { grounded, hasQuote } from "./grounded";

const text = "I’ve cleaned houses for 9 years.  Do the shower BEFORE the mirror, the steam just fogs it up again.";

// The quote: word for word, forgiving only case, spaces, curly quotes and punctuation.
assert.equal(hasQuote(text, "do the shower before the mirror, the steam just fogs it up again"), true);
assert.equal(hasQuote(text, "I've cleaned houses for 9 years"), true, "a straight quote for a curly one");
assert.equal(hasQuote(text, "do the mirror before the shower"), false);
assert.equal(hasQuote(text, "the steam always fogs it up again"), false, "one changed word is not a quote");
assert.equal(hasQuote(text, "the mirror"), false, "two words are not evidence");
assert.equal(hasQuote("we use showers beforehand", "use shower before the"), false, "whole words only");

const quote = "Do the shower before the mirror, the steam just fogs it up again";
assert.equal(grounded("Clean the shower first. Steam fogs the mirror.", quote), true);
assert.equal(grounded("Showers go first, mirrors last", quote), true, "a plural is the same word");
assert.equal(grounded("Use vinegar on hard water stains", quote), false, "a true tip the quote does not say");
assert.equal(grounded("Clean the shower before the mirror and save 20 minutes", quote), false, "a number the quote does not have");
assert.equal(grounded("Clean the mirror last", quote), false, "one shared word is a coincidence");
assert.equal(grounded("Septic tanks need pumping every 3 to 5 years", "pump the septic tank every 3-5 years"), true, "the numbers are the quote's");
assert.equal(grounded("A deposit of $1,500 is normal", "they asked for a 1500 deposit, is that normal?"), true, "1,500 is 1500");
assert.equal(grounded("", quote), false);

console.log("grounded.check: ok");
