/**
 * The five lines the founder confirms after every scan, and how they reach the documents unchanged.
 *
 *   npx tsx lib/cmo/business.check.ts
 */
import assert from "node:assert/strict";

import { applyBusiness, BusinessSchema, clampBusiness, sameBusiness } from "./business";
import type { OnboardingDrafts } from "./documents";

const cleaner = { name: "BrightNest", offer: "House cleaning", field: "House cleaning", customers: "Busy families", area: "Austin, TX" };

assert.deepEqual(BusinessSchema.parse({ ...cleaner, name: "  BrightNest  " }), cleaner, "trimmed");
assert.equal(BusinessSchema.parse({ ...cleaner, area: "" }).area, "", "a business that sells everywhere has no area");
for (const key of ["name", "offer", "field", "customers"] as const) assert.equal(BusinessSchema.safeParse({ ...cleaner, [key]: " " }).success, false, `${key} is needed`);
assert.equal(BusinessSchema.safeParse({ ...cleaner, customers: "x".repeat(161) }).success, false, "the database takes 160 characters");

// The model's answer: one line each, cut to what the form takes, at a word.
const long = clampBusiness({ ...cleaner, customers: `Busy\n families ${"who work late ".repeat(20)}`, area: undefined });
assert.ok(long.customers.length <= 160 && long.customers.startsWith("Busy families who work late"), long.customers);
assert.ok(!/\s$/.test(long.customers) && /(who|work|late)$/.test(long.customers), "cut at a word");
assert.equal(long.area, "");

// The confirmed lines are what the documents say, whatever the model wrote.
const drafts = { product: { name: "Wrong", category: "SaaS", one_liner: "Wrong", audience: "Founders", description: "kept" }, strategy: { icp: "Founders", pains: ["kept"] } } as unknown as OnboardingDrafts;
const applied = applyBusiness(drafts, cleaner);
assert.deepEqual(
  { name: applied.product.name, category: applied.product.category, one_liner: applied.product.one_liner, audience: applied.product.audience, area: applied.product.area, description: applied.product.description },
  { name: "BrightNest", category: "House cleaning", one_liner: "House cleaning", audience: "Busy families", area: "Austin, TX", description: "kept" },
);
// Word for word: `cmo_onboarding_answers` writes the Strategy again whenever its ideal customer differs from the answer.
assert.equal(applied.strategy.icp, "Busy families");
assert.deepEqual(applied.strategy.pains, ["kept"]);

// The same website is the same business, however the scan words its field this time (review, 2026-12-22).
const now = { site: "https://www.brightnest.com/", business: cleaner };
assert.equal(sameBusiness({ site: "brightnest.com/about", field: "Cleaning services" }, now), true);
assert.equal(sameBusiness({ site: "dunly.com", field: " house Cleaning " }, now), true, "a new website in the same field");
assert.equal(sameBusiness({ site: "dunly.com", field: "SaaS" }, now), false);
assert.equal(sameBusiness({ site: null, field: undefined }, now), false);

console.log("business.check: ok");
