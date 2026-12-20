import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/**
 * The frame is exactly the window on a desktop (owner, 2026-11-29): each column scrolls on its own, so the document
 * never does. A visually hidden label that escaped the Feed's scroll box once made the page 2,194 px tall, and a scroll
 * moved the whole frame up over an empty band.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

for (const path of ["/app", "/app/agents/x", "/app/agents/x/calendar", "/app/agents/x/composer", "/app/business", "/app/agents/reddit", "/app/analytics"]) {
  test(`${path}: the document is no taller than the window at 1440`, async ({ page }) => {
    await signIn(page, state().users.a);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${path}?sample=1`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    const { doc, win } = await page.evaluate(() => ({ doc: document.documentElement.scrollHeight, win: window.innerHeight }));
    expect(doc).toBeLessThanOrEqual(win);
  });
}
