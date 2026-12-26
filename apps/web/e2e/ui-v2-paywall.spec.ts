import { expect, test } from "@playwright/test";

/** What it costs, on the landing page: credits, no plan (owner, 2026-12-23). Demo mode itself: ui-v2-activation.spec.ts. */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test("the landing page's pricing: $10 to start, the day's prices, no plan", async ({ page }) => {
  await page.goto("/#pricing");
  const pricing = page.locator("#pricing");
  await expect(pricing).toContainText("Just $10 to start. No subscription.");
  await expect(pricing.locator("dt")).toHaveCount(3);
  await expect(pricing).not.toContainText(/month|per (lead|person|email)/i);
  await pricing.scrollIntoViewIfNeeded();
  await pricing.screenshot({ path: "test-results/landing-pricing-1440.png" });
});
