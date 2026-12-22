import { expect, test } from "@playwright/test";

import { POST_FORMATS } from "../lib/cmo/writer/formats";
import { ALL_HOOKS, BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES, READER_FORMULAS } from "../lib/cmo/writer/hooks";
import { sidewaysOverflow, signIn, state } from "./helpers";

/**
 * The Library is the hook library (owner, 2026-12-20: "library là của hooks"): the openings and body shapes every agent
 * writes from, read from `lib/cmo/writer/hooks.ts`. It held the Sales conversations until Sales was deleted (2026-12-18).
 * Screenshots: `test-results/library-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test("the Library shows every hook and post format, and the left panel counts them", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/library");

  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
  await expect(page.getByTestId("post-formats").locator("li")).toHaveCount(POST_FORMATS.length);
  await expect(page.getByTestId("hook-reader").locator("li")).toHaveCount(READER_FORMULAS.length);
  await expect(page.getByTestId("hook-measured").locator("li")).toHaveCount(MEASURED_SHAPES.length);
  await expect(page.getByTestId("hook-formulas").locator("li")).toHaveCount(HOOK_FORMULAS.length);
  await expect(page.getByTestId("hook-bodies").locator("li")).toHaveCount(BODY_SHAPES.length);
  // A measured shape carries its one real line.
  await expect(page.getByTestId("hook-measured")).toContainText(MEASURED_SHAPES[0]!.like);
  await page.screenshot({ path: "test-results/library-1440.png" });

  const link = page.getByTestId("context-library");
  await expect(link).toContainText(String(ALL_HOOKS.length + POST_FORMATS.length));
  await expect(link).not.toContainText("conversation");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/library");
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/library-390.png", fullPage: true });
});

test("old Library links still land on the Context panes", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.goto("/app/library?tab=voice");
  await expect(page).toHaveURL(/\/app\?doc=voice/);
});
