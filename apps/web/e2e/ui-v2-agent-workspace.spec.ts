import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ensureOnboarded, givePlan } from "./ui-v2-seed";

/**
 * One channel agent's workspace (owner, 2026-12-19: every feature of a channel lives on that channel's page).
 * Checks the frame and the tabs; the tabs' own contents are checked by the tasks that fill them.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test.beforeAll(async () => {
  await ensureOnboarded();
});

test("every channel has its tabs, and Reddit has one more", async ({ page }) => {
  const { users, url, service } = state();
  const { createClient } = await import("@supabase/supabase-js");
  await givePlan(createClient(url, service, { auth: { persistSession: false } }), users.a.id);
  await signIn(page, users.a);

  await page.goto("/app/agents/x");
  await expect(page.getByTestId("agent-tabs")).toBeVisible();
  await expect(page.getByTestId("agent-tabs").getByRole("link")).toHaveCount(5);
  await expect(page.getByTestId("agent-tab-drafts")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("agent-tab-rules")).toHaveCount(0);

  await page.goto("/app/agents/reddit");
  await expect(page.getByTestId("agent-tabs").getByRole("link")).toHaveCount(6);
  await expect(page.getByTestId("agent-tab-rules")).toBeVisible();
});

test("a channel we do not have, and a tab we do not have, are not pages", async ({ page }) => {
  const { users } = state();
  await signIn(page, users.a);

  // Review Focus 1: these must 404, not render an empty frame.
  for (const path of ["/app/agents/tiktok", "/app/agents/x/nope"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});
