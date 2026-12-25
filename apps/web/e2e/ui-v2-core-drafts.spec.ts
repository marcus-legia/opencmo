import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { openFeedCard, signIn, state } from "./helpers";
import { seedCoreDraft } from "./ui-v2-seed";

/**
 * The daily core draft on screen (core-drafts follow-ups Task 1): the planner the founder sets, the one Feed card for
 * three platforms, the three schedule cards its approval gives, and the Feed's way to the planner. The SQL of the same
 * flow is `supabase/tests/312_core_draft_flow.test.sql`. v2 build only: `npm run test:e2e:v2`.
 */
test.skip(
  process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2",
  "v2 UI only: run with npm run test:e2e:v2",
);

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

test("an agent's Settings tab sets how often that channel posts, and saves it to the plan", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);
  // How often each channel posts lives on that agent's page since 2026-12-19; the business keeps what to write.
  await page.goto("/app/agents/threads/settings");
  const settings = page.getByTestId("agent-settings");
  const cadence = settings.getByTestId("agent-cadence");
  await expect(cadence).toContainText("1");
  await cadence.getByRole("button", { name: "More posts" }).click();
  await expect(cadence).toContainText("2");
  await expect
    .poll(
      async () =>
        (
          (
            await admin()
              .from("profiles")
              .select("posting_plan")
              .eq("id", user.id)
              .single()
          ).data?.posting_plan as { text: { threads: number } }
        ).text.threads,
    )
    .toBe(2);
  // Two is as many as the calendar has times for (2026-12-23); LinkedIn has one.
  await expect(cadence.getByRole("button", { name: "More posts" })).toBeDisabled();
  await page.goto("/app/agents/linkedin/settings");
  await expect(cadence).toContainText("1");
  await expect(cadence.getByRole("button", { name: "More posts" })).toBeDisabled();
});

test("one Feed card for three platforms; approving it gives the three schedule cards", async ({
  page,
}) => {
  const db = admin();
  const { user, itemId, cardId } = await seedCoreDraft();
  await signIn(page, user);
  await page.goto("/app");
  const row = page.locator(
    `[data-testid="feed-row"][data-card-id="${cardId}"]`,
  );
  await expect(row).toContainText("Post for 3 platforms");
  // The one waiting card opens on its own; `openFeedCard` clicks Review only when the row is closed.
  await openFeedCard(page, "Post for 3 platforms");
  const targets = row.getByTestId("post-targets");
  await expect(targets).toContainText("One post, goes out on");
  await expect(targets.locator("ul > li")).toHaveText([
    "X",
    "Threads",
    "LinkedIn",
  ]);

  await row
    .getByTestId("approval-card")
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await db
            .from("content_items")
            .select("status")
            .eq("id", itemId)
            .single()
        ).data?.status,
    )
    .toBe("approved");

  // X rides on the post card's time (its schedule approval is the post card's); Threads and LinkedIn ask on a card each.
  const deliverable = (
    await db
      .from("deliverables")
      .select("id")
      .eq("ref_kind", "content_item")
      .eq("ref_id", itemId)
      .single()
  ).data!.id;
  const schedule = async () => {
    const slots =
      (
        await db
          .from("schedule_slots")
          .select("id, platform, mode, status")
          .eq("deliverable_id", deliverable)
      ).data ?? [];
    const cards =
      (
        await db
          .from("approvals")
          .select("ref_id, status")
          .eq("ref_kind", "schedule_slot")
          .in(
            "ref_id",
            slots.length
              ? slots.map((s) => s.id)
              : ["00000000-0000-0000-0000-000000000000"],
          )
      ).data ?? [];
    return slots
      .map(
        (s) =>
          `${s.platform} ${s.mode} ${cards.find((c) => c.ref_id === s.id)?.status ?? "no card"}`,
      )
      .sort();
  };
  await expect
    .poll(schedule)
    .toEqual([
      "linkedin publish waiting",
      "threads publish waiting",
      "x publish approved",
    ]);

  // The two cards still to decide reach the Feed.
  await page.reload();
  const slotCards =
    (
      await db
        .from("approvals")
        .select("id")
        .eq("ref_kind", "schedule_slot")
        .eq("status", "waiting")
        .eq("user_id", user.id)
    ).data ?? [];
  expect(slotCards).toHaveLength(2);
  for (const c of slotCards)
    await expect(
      page.locator(`[data-testid="feed-row"][data-card-id="${c.id}"]`),
    ).toBeVisible();
});

test("the post plan is a business document: the content plan saves, the Calendar links to it", async ({
  page,
}) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);
  // The Feed no longer has its own way into the plan; the Calendar says what the plan is and links to it.
  await page.goto("/app");
  await expect(page.getByTestId("feed-posting-plan")).toHaveCount(0);
  await page.goto("/app/agents/x/calendar");
  await expect(page.getByTestId("posting-plan")).toHaveCount(0);
  await page.getByTestId("calendar-plan-line").getByRole("link", { name: "Edit plan →" }).click();
  // What to write is a business document (owner, 2026-12-19): the plan link opens it.
  await expect(page).toHaveURL(/\/app\/business\?d=post_plan$/);

  // The founder's own rules are on Context, each row with its own Save.
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page).toHaveURL(/tab=context$/);
  await page.getByRole("button", { name: "Edit Your own rules" }).click();
  await page.getByLabel("Your own rules", { exact: true }).fill("Week 1: why invoices get paid late.");
  await page.getByTestId("plan-rule-rules").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("plan-rule-rules")).toContainText("Week 1: why invoices get paid late.");
  // A post for a set day is one line of the same plan.
  await page.getByRole("tab", { name: "What to write" }).click();
  await page.getByRole("button", { name: "Add a post for a set day" }).click();
  await page.getByLabel("What the post is about").fill("One lesson from a customer call");
  await page.getByRole("button", { name: "Friday" }).click();
  await page.getByRole("button", { name: "Add post" }).click();
  await expect(page.getByTestId("plan-day")).toContainText("One lesson from a customer call");
  await expect
    .poll(async () => {
      const { data } = await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "post_plan").maybeSingle();
      const body = (data?.body ?? {}) as { content_plan?: string };
      return body.content_plan;
    })
    .toBe("Every Friday: One lesson from a customer call\n\nMy own rules:\nWeek 1: why invoices get paid late.");
});

test("the post itself is the editor: click the words, change them, and Approve sends what is on the card", async ({
  page,
}) => {
  const db = admin();
  const { user, itemId } = await seedCoreDraft();
  await signIn(page, user);
  await page.goto("/app");
  await openFeedCard(page, "Post for 3 platforms");
  const card = page.getByTestId("approval-card");

  // Until 2026-12-13 this took an "Edit" button first, and the post was replaced by a 96px box with its own label.
  await expect(card.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Stop editing" })).toHaveCount(0);
  await expect(card.getByTestId("post-editor")).toHaveCount(0);

  // Clicking the words turns them into the editor, in place.
  await card.getByRole("button", { name: "Edit the post" }).click();
  const editor = card.getByTestId("post-editor");
  await expect(editor).toBeFocused();
  // It is as tall as what it holds: no scrollbar inside the post.
  const fits = await editor.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  expect(fits).toBe(true);

  await editor.fill("A post the founder wrote over the top of ours.");
  // What was fixed is asked for once the words differ, and it is optional.
  await expect(card.getByText("What did you fix?")).toBeVisible();

  await card.getByRole("button", { name: "Approve", exact: true }).click();
  await expect
    .poll(async () => (await db.from("content_items").select("final_text").eq("id", itemId).single()).data?.final_text)
    .toBe("A post the founder wrote over the top of ours.");
});
