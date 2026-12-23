import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { openFeedCard, sidewaysOverflow, signIn, state } from "./helpers";
import { seedCoreDraft } from "./ui-v2-seed";

/**
 * One draft, five first lines (owner, 2026-12-22): the card shows the post in its format, the founder picks how it
 * opens, what they fixed in the body stays, and Approve sends exactly what is on screen. v2 build only.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const REST = "\n\nPeople forget. Few of them refuse.\n\nPut the amount in the subject line.";
const LINES = [
  "Late invoices are mostly a memory problem.",
  "Would you send a second reminder on day three?",
  "Your client did not decide to pay you late.",
  "The first reminder feels rude and almost never is.",
  "Send the first reminder on day three.",
];

test("the founder picks a first line, keeps their own fix, and approves what they see", async ({ page }) => {
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const versions = LINES.map((line) => line + REST);
  const { user, itemId, cardId } = await seedCoreDraft({
    text: versions[0], alternates: versions.slice(1), targets: ["x", "threads"],
    format: "habit_fix", hooks: ["BELIEF CORRECTION", "WHICH ONE ARE YOU", "LOOKS LIKE ONE THING, IS ANOTHER", "PERMISSION", ""],
    from: { topic: "Getting paid on time", kind: "mistake", line: "Few late clients refuse", url: "https://www.reddit.com/r/freelance/comments/1/", place: "r/freelance" },
  });
  await signIn(page, user);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // A draft with five first lines is listed on its agent's page too (the contract took three until 2026-12-22).
  await page.goto("/app/agents/x");
  await expect(page.getByTestId("writer-row").filter({ hasText: LINES[0]!.slice(0, 20) })).toBeVisible();
  await page.goto("/app");
  await openFeedCard(page, LINES[0]!.slice(0, 20));
  const card = page.locator(`[data-testid="feed-row"][data-card-id="${cardId}"]`).getByTestId("approval-card");

  await expect(card.getByTestId("post-format")).toHaveText("Fix a habit");
  await expect(card.getByTestId("post-from")).toHaveText("From: Getting paid on time · Common mistake · See the post ↗");
  const lines = card.getByTestId("post-first-lines");
  await expect(lines).toContainText("Pick a first line");
  await expect(lines.getByRole("radio")).toHaveCount(5);
  await expect(lines.getByRole("radio").first()).toBeChecked();
  await expect(lines).toContainText("Belief correction");
  await expect(lines).toContainText("As written");
  await card.screenshot({ path: "test-results/first-lines-1440.png" });

  // The post is its own editor: a fix in the body survives trying another opening.
  await card.getByRole("button", { name: "Edit the post" }).click();
  const editor = card.getByTestId("post-editor");
  await expect(editor).toHaveValue(versions[0]!);
  await editor.fill(versions[0]!.replace("Few of them refuse.", "Hardly anyone refuses."));
  await lines.getByText(LINES[2]!).click();
  const mine = versions[2]!.replace("Few of them refuse.", "Hardly anyone refuses.");
  // Picking leaves the editor, so the post reads as text again.
  await expect(card.getByRole("button", { name: "Edit the post" })).toHaveText(mine, { useInnerText: true });
  await expect(lines.getByRole("radio").nth(2)).toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await card.screenshot({ path: "test-results/first-lines-390.png" });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await card.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await db.from("content_items").select("status, final_text").eq("id", itemId).single()).data)
    .toEqual({ status: "approved", final_text: mine });
  expect((await db.from("cmo_draft_outcomes").select("chosen_version").eq("item_id", itemId).single()).data).toEqual({ chosen_version: 2 });
});

test("LinkedIn always writes its own posts; Threads still has the switch", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);
  await page.goto("/app/agents/linkedin/settings");
  await expect(page.getByTestId("agent-own-posts")).toBeDisabled();
  await expect(page.getByTestId("agent-own-posts")).toBeChecked();
  await expect(page.getByTestId("agent-settings")).toContainText("each is planned and drafted on its own");
  await page.goto("/app/agents/threads/settings");
  await expect(page.getByTestId("agent-own-posts")).toBeEnabled();
});
