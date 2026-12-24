import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { POST_FORMATS } from "../lib/cmo/writer/formats";
import { BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES, READER_FORMULAS } from "../lib/cmo/writer/hooks";
import { sidewaysOverflow, signIn, state } from "./helpers";

/**
 * The Library (owner, 2026-12-23): the ideas posts teach, on the shelves of the content pillars, and the hooks and
 * formats they are written in as a second tab. Screenshots: `test-results/library-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const admin = () => createClient(state().url, state().service, { auth: { persistSession: false } });

test("Post ideas: the plan's lines are on their shelves; pin, add and remove are kept", async ({ page }) => {
  const user = state().users.a;
  const db = admin();
  const shelves = ["Late invoices", "Pricing a project", "First clients"];
  // The other specs keep the plan this founder had.
  const { data: last } = await db.from("marketing_documents_latest").select("version").eq("user_id", user.id).eq("kind", "post_plan").maybeSingle<{ version: number }>();
  const saved = await db.from("marketing_documents").insert({
    user_id: user.id, kind: "post_plan", version: (last?.version ?? 0) + 1, created_by: "agent",
    body: { topics: shelves, channels: ["x"], rhythm: "", content_plan: "", pillars: shelves.map((name, i) => ({ name, promise: "", standing: "", proof: "reasoned", evidence: i === 2 ? [] : [`${name}: first idea`, `${name}: second idea`], formats: [], quotes: [], sources: [] })) },
  });
  expect(saved.error).toBeNull();

  // A post on the calendar the Library had no idea for.
  const waiting = randomUUID();
  try {
    await signIn(page, user);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const planned = await db.from("content_items").insert({
      id: waiting, user_id: user.id, department: "post", platform: "X", day: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), idea: "Today's post, from your content plan", status: "planned",
      body: { slot: 0, targets: ["x"], planned_from: "day_fill" },
    });
    expect(planned.error).toBeNull();
    await page.goto("/app/library");
    await expect(page.getByTestId("ingredient-shelf")).toHaveCount(3);
    const shelf = page.getByRole("region", { name: "Late invoices" });
    await expect(shelf).toContainText("2 ideas");
    await expect(page.getByRole("region", { name: "First clients" })).toContainText("No ideas left for this topic. Add one below.");

    await shelf.getByLabel("Add your own idea to Late invoices").fill("Ask for half up front");
    await shelf.getByRole("button", { name: "Add" }).click();
    await expect(shelf).toContainText("3 ideas");
    // Adding one gives the waiting post an idea at once, not on the morning it is written.
    await expect.poll(async () => (await db.from("content_items").select("body").eq("id", waiting).single<{ body: { plan?: { pillar?: string } } }>()).data?.body.plan?.pillar).toBeTruthy();
    await shelf.getByRole("button", { name: "Use next: Late invoices: second idea" }).click();
    await expect(shelf.getByTestId("ingredient").first()).toContainText("second idea");
    await shelf.getByRole("button", { name: "Remove: Late invoices: first idea" }).click();
    await expect(shelf).toContainText("2 ideas");

    await page.reload();
    await expect(shelf.getByTestId("ingredient")).toHaveCount(2);
    await expect(shelf.getByTestId("ingredient").first()).toContainText("second idea");
    await expect(shelf.getByTestId("ingredient").last()).toContainText("Ask for half up front");
    await expect(shelf.getByTestId("ingredient").last()).toContainText("Added by you");
    const { data: rows } = await db.from("ingredients").select("line, status, origin").eq("user_id", user.id).eq("pillar", "Late invoices").order("line");
    expect(rows).toEqual([
      { line: "Ask for half up front", status: "new", origin: "founder" },
      { line: "Late invoices: first idea", status: "removed", origin: "plan" },
      { line: "Late invoices: second idea", status: "new", origin: "plan" },
    ]);

    await page.goto("/app/library?sample=1");
    await page.screenshot({ path: "test-results/library-ingredients-1440.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await sidewaysOverflow(page);
    expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
    await page.screenshot({ path: "test-results/library-ingredients-390.png", fullPage: true });
  } finally {
    await db.from("content_items").delete().eq("id", waiting);
    await db.from("marketing_documents").delete().eq("user_id", user.id).eq("kind", "post_plan").eq("version", (last?.version ?? 0) + 1);
    await db.from("ingredients").delete().eq("user_id", user.id).in("pillar", shelves);
  }
});

test("the Library shows every hook and post format, and the left panel says what is in it", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/library");
  await page.getByRole("link", { name: "Templates" }).click();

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
  await expect(link).toContainText("Post ideas");
  await expect(link).not.toContainText("conversation");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/library?view=hooks");
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/library-390.png", fullPage: true });
  await page.getByTestId("post-formats").locator("summary").first().click();
  await expect(page.getByTestId("post-formats").locator("li").first()).toBeVisible();
  await page.screenshot({ path: "test-results/library-open-390.png" });
});

test("old Library links still land on the Context panes", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.goto("/app/library?tab=voice");
  await expect(page).toHaveURL(/\/app\?doc=voice/);
});
