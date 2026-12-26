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

test("the landing page's example month: $50,000 won beside the price list's cost, said to be an example", async ({ page }) => {
  await page.goto("/");
  const worth = page.locator("#worth");
  await expect(worth.getByRole("heading", { level: 2 })).toHaveText("Say you win five clients worth $50,000. The cold emails cost $58.");
  await expect(worth).toContainText("An example month");
  await expect(worth).toContainText("not a customer’s result or a promise");
  await worth.getByLabel("What one client is worth").fill("2000");
  await worth.getByLabel(/^Clients won/).fill("2");
  await expect(worth.getByRole("status")).toHaveText("$4,000 won, $58 for the emails");
  await expect(worth).toContainText("Your numbers");
  // The wins cannot pass the answers.
  await worth.getByLabel("Emails a month").fill("200");
  await worth.getByLabel(/^Clients won/).press("End");
  await expect(worth.getByLabel(/^Clients won/)).toHaveValue("2");
});
