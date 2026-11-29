import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/** Settings and Billing as the founder sees them, at a desktop and a phone width: screenshots for the look review. */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

test("Settings and Billing look: every section at 1440 and 390", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, state().users.a);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [name, path, ready] of [
    ["settings", "/app/settings", "settings-delete-account"],
    ["billing", "/app/billing", "billing-plan"],
  ] as const) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(path);
      await expect(page.getByTestId(ready).filter({ visible: true })).toBeVisible();
      await page.waitForTimeout(800);
      // The app scrolls its own column, not the page: grow the window to the column's height for one full shot.
      const tall = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll("main")].map((m) => m.scrollHeight + m.getBoundingClientRect().top)));
      await page.setViewportSize({ width, height: Math.min(Math.ceil(tall) + 40, 9000) });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/look-${name}-${width}.png`, fullPage: true });
    }
  }
});
