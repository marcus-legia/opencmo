import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/** Post's three tabs (Drafts, Calendar, Plan) and the Feed, at a desktop and a phone width: screenshots for the look review. */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

test("Post tabs look: Drafts, Calendar, Plan and the Feed at 1440 and 390", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, state().users.a);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [name, path, ready] of [
    ["drafts", "/app/writer", "post-tabs"],
    ["calendar", "/app/schedule", "calendar-plan-line"],
    ["composer", "/app/compose", "v2-composer"],
    ["plan", "/app/plan", "plan-content"],
    ["feed", "/app", "dash-headline"],
  ] as const) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(path);
      await expect(page.getByTestId(ready).filter({ visible: true }).first()).toBeVisible();
      await page.waitForTimeout(800);
      const tall = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll("main")].map((m) => m.scrollHeight + m.getBoundingClientRect().top)));
      await page.setViewportSize({ width, height: Math.min(Math.ceil(tall) + 40, 9000) });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/look-post-${name}-${width}.png`, fullPage: true });
    }
  }
});
