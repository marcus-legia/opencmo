import { expect, test } from "@playwright/test";

import { FEATURE_LINKS } from "../components/features/list";

/** The search pages: each one opens signed out, has its own words, and the footer links to all of them. */
test("search pages render, link to each other and fit a phone", async ({ page }) => {
  const titles = new Set<string>();
  for (const { slug } of FEATURE_LINKS) {
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.goto(`/${slug}`))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/${slug}$`));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    titles.add(await page.title());
    for (const link of FEATURE_LINKS) await expect(page.getByRole("contentinfo").getByRole("link", { name: link.name, exact: true })).toBeVisible();
  }
  expect(titles.size).toBe(FEATURE_LINKS.length);
  expect((await page.goto("/no-such-page"))?.status()).toBe(404);
});

test("the free tools answer as you type", async ({ page }) => {
  await page.goto("/social-media-character-counter");
  await page.getByLabel("Your post").fill("word ".repeat(80));
  await expect(page.getByRole("heading", { name: "As a thread of 2" })).toBeVisible();
  await page.goto("/cold-email-checker");
  await expect(page.getByText("A placeholder is still in the text")).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("");
  await expect(page.getByRole("status")).toHaveText("Paste an email to check it");
});
