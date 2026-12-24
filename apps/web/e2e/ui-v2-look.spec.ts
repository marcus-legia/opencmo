import { mkdirSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { sidewaysOverflow, signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/**
 * U9 look check: every v2 screen at 1440 and 390 on fixtures, plus axe. Screenshots land next to the frames in
 * docs/shots/2026-10-27-ui-build-frames/ for side-by-side review. Runs with `npm run test:e2e:v2`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

const OUT = join(__dirname, "..", "..", "..", "docs", "shots", "2026-10-27-ui-build-frames");

/** Session B's screens; Session C appends its pages here as they land. */
const SCREENS: { name: string; path: string; ready: string }[] = [
  { name: "dashboard", path: "/app?sample=1", ready: "v2-dashboard" },
  { name: "design", path: "/app/design", ready: "v2-design" },
  { name: "inbox", path: "/app/inbox?sample=1", ready: "approval-queue" },
  { name: "inbox-card", path: "/app/inbox/card-post", ready: "inbox-card-page" },
  // P5 C0: the slideshow card on its fixture.
  { name: "inbox-card-slideshow", path: "/app/inbox/card-slideshow", ready: "inbox-card-page" },
  // Session C's pages on their fixtures (`?sample=1`), so the screenshots compare with the frames.
  ...["analytics", "research", "studio", "settings", "setup", "business"].map((name) => ({
    name,
    path: `/app/${name}?sample=1`,
    ready: `v2-${name}`,
  })),
  // Writer and its calendar moved into the agent pages on 2026-12-19; the Library holds the hooks since 2026-12-20, and the ideas since 2026-12-23.
  { name: "writer", path: "/app/agents/x?sample=1", ready: "v2-writer" },
  { name: "schedule", path: "/app/agents/x/calendar?sample=1", ready: "v2-schedule" },
  { name: "library", path: "/app/library?sample=1", ready: "library" },
  { name: "library-hooks", path: "/app/library?view=hooks", ready: "hook-library" },
  // Brain and Library are panes of the Context drawer over the feed (plan 2026-11-10-today-in-place).
  ...["plan", "learned", "voice", "skills"].map((pane) => ({ name: `drawer-${pane}`, path: `/app?doc=${pane}&sample=1`, ready: "v2-dashboard" })),
];

for (const screen of SCREENS) {
  test(`${screen.name}: no serious axe violation, no page scroll at 390`, async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await signIn(page, state().users.a);
    // Robots and packets stop under reduced motion; screenshots then compare stable frames.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(screen.path);
      // Visible only: while the page streams, React keeps the next Suspense segment in a hidden `<div id="S:0">` until
      // its reveal script runs, so for a moment the screen's root is in the DOM twice (CI run 43843071368, dashboard).
      await expect(page.getByTestId(screen.ready).filter({ visible: true })).toBeVisible();
      // Screens read their data client-side: look (and run axe) once loading blocks are gone.
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      // Lists that load after the page (Research, the numbers) show "Loading…" until they arrive: a
      // screenshot taken before then reviewed nothing (review of #239).
      await expect(page.locator("main").getByText(/^Loading…$/)).toHaveCount(0, { timeout: 30_000 });
      const overflow = await sidewaysOverflow(page);
      expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(width);
      await page.screenshot({ path: join(OUT, `${screen.name}-${width}.png`), fullPage: true });

      // Next streams the page's metadata after its body, and a screen that polls (Setup) can catch axe between two
      // renders: a few tries over a few seconds. A real violation is there every time and still fails.
      await expect(page).toHaveTitle(/.+/);
      await expect(async () => {
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
        const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      }).toPass({ timeout: 10_000 });
    }
  });
}
