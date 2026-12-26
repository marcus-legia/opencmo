import { expect, test, type Page } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ensureOnboarded, givePlan, seedCoreDraft } from "./ui-v2-seed";

/**
 * One channel agent's workspace (owner, 2026-12-19: every feature of a channel lives on that channel's page).
 * Checks the frame and the tabs; the tabs' own contents are checked by the tasks that fill them.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

/** The app streams its frame before a page can say it does not exist, so the answer is this page with status 200. */
async function expectNoPage(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "This page isn’t here." }), path).toBeVisible();
}

test.beforeAll(async () => {
  await ensureOnboarded();
});

test("every channel has its tabs, and Reddit has Rules in place of Numbers", async ({ page }) => {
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
  await expect(page.getByTestId("agent-tabs").getByRole("link")).toHaveCount(5);
  await expect(page.getByTestId("agent-tab-rules")).toBeVisible();
});

test("a channel we do not have, and a tab we do not have, are not pages", async ({ page }) => {
  const { users } = state();
  await signIn(page, users.a);

  // Review Focus 1: these are the not-found page, not an empty frame.
  for (const path of ["/app/agents/tiktok", "/app/agents/x/nope"]) {
    await expectNoPage(page, path);
  }
});

test("one core post is one card on every channel it goes to", async ({ page }) => {
  const { url, service } = state();
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(url, service, { auth: { persistSession: false } });
  // X 1 + Threads 1 + LinkedIn 1, one post targeting all three.
  const { user, itemId } = await seedCoreDraft();
  await signIn(page, user);

  await page.goto("/app/agents/x");
  const row = page.locator(`#post-${itemId}`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId("writer-also")).toHaveText("The same post also goes to Threads and LinkedIn.");

  // The same one post, claimed by another of its channels — not a second draft.
  await page.goto("/app/agents/threads");
  await expect(page.getByTestId("writer-row")).toHaveCount(1);
  await expect(page.locator(`#post-${itemId}`).getByTestId("writer-also")).toHaveText("The same post also goes to X and LinkedIn.");
  // On this page it is a Threads post: its row and its Composer are Threads', not those of the first channel.
  await expect(page.locator(`#post-${itemId}`)).toContainText("Threads post:");
  await expect(page.locator(`#post-${itemId}`).getByTestId("writer-open-composer")).toHaveAttribute("href", /^\/app\/agents\/threads\/composer\?/);

  // Review Focus 2: approving it on one channel's page clears it on the others.
  await page.goto("/app/agents/x");
  await page.locator(`#post-${itemId}`).getByTestId("approval-card").getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await db.from("content_items").select("status").eq("id", itemId).single()).data?.status).toBe("approved");

  await page.goto("/app/agents/threads");
  await expect(page.locator(`#post-${itemId}`)).not.toHaveAttribute("data-open", "true");
  await expect(page.getByTestId("writer-row").filter({ hasText: "Approve" })).toHaveCount(0);
});

test("the composer tab writes for its own channel only", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);

  await page.goto("/app/agents/linkedin/composer");
  await expect(page.getByTestId("v2-composer")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Write a LinkedIn post" })).toBeVisible();
  // No way to wander off this channel from inside its own page.
  await expect(page.getByTestId("composer-platform-x")).toHaveCount(0);
  // Nor by hand through the address.
  await page.goto("/app/agents/linkedin/composer?platform=x");
  await expect(page.getByRole("heading", { name: "Write a LinkedIn post" })).toBeVisible();

  // Review Focus 4: a channel with no account still writes; it just says what it cannot do.
  await page.goto("/app/agents/facebook/composer");
  await expect(page.getByTestId("v2-composer")).toBeVisible();
  await expect(page.getByText("no account connected, so nothing goes out on its own")).toBeVisible();
});

test("calendar and numbers tabs stay on their channel", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);

  await page.goto("/app/agents/x/calendar");
  await expect(page.getByTestId("v2-schedule")).toBeVisible();
  // The all-channel chips belong to the Feed's week, not to a channel's own.
  await expect(page.getByRole("group", { name: "Platform" })).toHaveCount(0);

  // Review Focus 5: a channel that never posted says so instead of drawing an empty chart.
  await page.goto("/app/agents/facebook/numbers");
  await expect(page.getByTestId("analytics-empty")).toBeVisible();

  // Reddit has no Numbers (owner, 2026-12-20): its API is closed. No tab, and no page at the address.
  await page.goto("/app/agents/reddit");
  await expect(page.getByTestId("agent-tab-numbers")).toHaveCount(0);
  await expectNoPage(page, "/app/agents/reddit/numbers");
});

test("the control panel sits beside every tab but Settings", async ({ page }) => {
  await signIn(page, state().users.a);
  for (const path of ["/app/agents/x", "/app/agents/x/composer", "/app/agents/x/calendar", "/app/agents/reddit/rules"]) {
    await page.goto(path);
    await expect(page.getByTestId("agent-panel"), path).toBeVisible();
  }
  await page.goto("/app/agents/x/settings");
  await expect(page.getByTestId("agent-panel")).toHaveCount(0);
  await expect(page.getByTestId("agent-settings")).toBeVisible();
});

test("rules is Reddit's tab, settings keeps only the switches", async ({ page }) => {
  const { users } = state();
  await signIn(page, users.a);

  await page.goto("/app/agents/reddit/rules");
  await expect(page.getByTestId("rules-library")).toBeVisible();
  await expect(page.getByTestId("agent-tab-rules")).toHaveAttribute("aria-current", "page");

  // Review Focus 3: no other channel has communities, so no other channel has the page.
  await expectNoPage(page, "/app/agents/x/rules");

  await page.goto("/app/agents/x/settings");
  for (const id of ["agent-active", "agent-cadence", "agent-own-posts", "agent-account"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  // The links out are gone: their destinations are tabs of this page now. The post plan is the business's, shared by
  // every agent, so it is the one link out (2026-12-20).
  await expect(page.getByTestId("agent-drafts")).toHaveCount(0);
  await expect(page.getByTestId("agent-plan")).toHaveAttribute("href", "/app/business?d=post_plan");
  await expect(page.getByTestId("agent-rules")).toHaveCount(0);
  // Communities are Reddit's alone.
  await expect(page.getByTestId("reddit-subs")).toHaveCount(0);
  await page.goto("/app/agents/reddit/settings");
  await expect(page.getByTestId("reddit-subs")).toBeVisible();
});

test("the feed leads with the agents and opens the week in place", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);
  await page.goto("/app");

  await expect(page.getByTestId("feed-agents")).toBeVisible();
  // Agents first, then the drafts below them.
  const order = await page.evaluate(() => {
    const agents = document.querySelector('[data-testid="feed-agents"]');
    const queue = document.querySelector('[data-testid="approval-queue"]');
    if (!agents || !queue) return "missing";
    return agents.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING ? "agents first" : "queue first";
  });
  expect(order).toBe("agents first");

  const url = page.url();
  await page.getByTestId("week-switch-week").click();
  await expect(page.getByTestId("v2-schedule")).toBeVisible();
  expect(page.url()).toBe(url);
});

test("what to write and how you write live with the business documents", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);

  await page.goto("/app/business?d=post_plan");
  await expect(page.getByTestId("business-post-plan")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a post for a set day" })).toBeVisible();
  // How you write holds for every post: it is Context, not one week's subjects.
  await expect(page.getByTestId("business-voice")).toBeHidden();
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.getByTestId("business-voice")).toBeVisible();
  // How often each channel posts is its agent's business, not this page's.
  await expect(page.getByTestId("posting-plan")).toHaveCount(0);
});
