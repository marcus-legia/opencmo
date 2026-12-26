/**
 *     cd apps/web && npx tsx lib/cmo/jobs/price-card.check.ts
 */
import assert from "node:assert/strict";

import { costLine, researchCard } from "./price-card";
import { JOB_PRICES } from "./progress";

assert.equal(costLine(researchCard("What hooks work").credits), "Uses 0.11 credits.");
assert.equal(costLine(1000), "Uses 1.00 credit.");
assert.equal(costLine(JOB_PRICES.publish_post ?? 0), "Uses no credits.");
assert.equal(costLine(5, true), "Free: this scan uses no credits.");
console.log("price-card: ok");
