import { expect, test } from "@playwright/test";

/** What it costs, on the landing page: credits, no plan (owner, 2026-12-23). Demo mode itself: ui-v2-activation.spec.ts. */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test("the landing page's pricing: $10 to start, what a month of work comes to, no plan", async ({ page }) => {
  await page.goto("/#pricing");
  const pricing = page.locator("#pricing");
  await expect(pricing).toContainText("Just $10 to start. No subscription.");
  await expect(pricing.locator("dt")).toHaveCount(4);
  // Creem does not allow selling lists of people: the page prices a month of work, never one business or one email.
  await expect(pricing).not.toContainText(/per (lead|person|business|email)|(a|each) (lead|business|email) costs/i);
  await pricing.getByRole("button", { name: /^1,000 emails/ }).click();
  await expect(pricing.getByRole("status")).toHaveText("About $33 for the month");
  await pricing.getByRole("button", { name: /^Both/ }).click();
  await expect(pricing.getByRole("status")).toHaveText("About $83 for the month");
  await expect(pricing.locator("[data-network][aria-pressed=true]")).toHaveCount(4);
  await pricing.scrollIntoViewIfNeeded();
  await pricing.screenshot({ path: "test-results/landing-pricing-1440.png" });
});
