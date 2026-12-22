import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { finishTour, signIn, state } from "./helpers";

/**
 * Setup shows its work (CMO review 3, 3.2), with the fake model (`OPENCMO_AGENT_FAKE=1`/`OPENCMO_AI_FAKE=1`) and a
 * `.test` website. `?site=` starts the run at once; the steps appear in order, the answers are saved, Skip hides the
 * questions; then the tour (Business, Post), and a founder without a plan lands on the paywall (hard paywall,
 * owner 2026-11-30). Screenshots at 1280 px and 390 px: `test-results/setup-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

async function newFounder() {
  const email = `e2e-setup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.local`;
  const password = "e2e-setup-password";
  const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`could not create the founder: ${error?.message}`);
  return { email, password, id: data.user.id };
}

for (const width of [1280, 390]) {
  test(`at ${width} px: the steps in order, the answers saved, the tour, then the paywall`, async ({ page }) => {
    test.setTimeout(240_000);
    const user = await newFounder();
    // One width in each theme (the theme follows the system); the other theme is shot on the website step below.
    const theme = width === 1280 ? "light" : "dark";
    await page.emulateMedia({ colorScheme: theme });
    await signIn(page, user);
    await page.setViewportSize({ width, height: 900 });
    // `?site=` from the landing starts reading at once (free-scan B4): no website form, the progress shows.
    await page.goto("/app/setup?site=paylane.test");
    await expect(page.getByRole("heading", { name: "Start with your website." })).toHaveCount(0);
    // Before anything is written, the founder confirms who they are (owner, 2026-12-22), and can correct a line.
    const confirm = page.getByTestId("confirm-business");
    await expect(confirm.getByRole("heading", { name: "Does this look right?" })).toBeVisible();
    await expect(confirm.getByLabel("Business", { exact: true })).toHaveValue("paylane");
    await expect.poll(async () => (await admin().from("cmo_runs").select("id").eq("user_id", user.id)).data?.length, { message: "nothing starts before Confirm" }).toBe(0);
    await page.screenshot({ path: `test-results/setup-confirm-${width}-${theme}.png` });
    await confirm.getByLabel("Customers").fill("");
    await expect(confirm.getByRole("button", { name: "Confirm" })).toBeDisabled();
    await confirm.getByLabel("Customers").fill("Freelance designers who invoice monthly");
    await confirm.getByLabel("Field").fill("Bookkeeping");
    await confirm.getByRole("button", { name: "Confirm" }).click();
    const progress = page.getByTestId("setup-progress");
    await expect(progress).toBeVisible();
    const steps = progress.getByTestId("setup-step");
    await expect.poll(() => steps.count()).toBeGreaterThanOrEqual(7);
    await expect(steps.first()).toContainText("Reading your website");
    // The fake model can finish before the first 2 s poll, so the shot may show the list before its first step.
    await page.screenshot({ path: `test-results/setup-${width}-${theme}.png` });
    // The theme follows the system: the other theme, without a reload (a reload would not start a second run).
    await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
    await page.screenshot({ path: `test-results/setup-${width}-${theme === "light" ? "dark" : "light"}.png` });
    await page.emulateMedia({ colorScheme: theme });

    // Answer while it works: the handle, LinkedIn as well as X, and where they heard of us.
    const questions = page.getByTestId("setup-questions");
    await questions.getByLabel("Your X handle").fill("@paylane_hq");
    await questions.getByRole("checkbox", { name: "X", exact: true }).check();
    await questions.getByRole("checkbox", { name: "LinkedIn" }).check();
    await questions.getByLabel("How did you hear about Ferreto?").selectOption("reddit");
    await questions.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("setup-questions-saved")).toBeVisible();
    const { data: profile } = await admin().from("profiles").select("x_handle, post_platforms, heard_from, sells_to").eq("id", user.id).single();
    expect(profile).toEqual({ x_handle: "paylane_hq", post_platforms: ["linkedin", "x"], heard_from: "reddit", sells_to: "Freelance designers who invoice monthly" });

    // Once the documents are written, the tour: what Ferreto read can be corrected before it writes with it.
    await expect(page.getByTestId("setup-tour")).toBeVisible({ timeout: 180_000 });
    await expect(page.getByTestId("tour-one_liner")).not.toHaveValue("");
    await page.screenshot({ path: `test-results/setup-tour-${width}-${theme}.png` });
    await finishTour(page);
    // The tour's end: the paywall, with the trial offer, on every page until a plan is on.
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("paywall")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start 3-day free trial" }).first()).toBeVisible();
    await page.screenshot({ path: `test-results/paywall-${width}-${theme}.png`, fullPage: true });
    await page.goto("/app/agents/x");
    await expect(page.getByTestId("paywall")).toBeVisible();
    const { data: done } = await admin().from("profiles").select("setup_done_at").eq("id", user.id).single();
    expect(done!.setup_done_at).not.toBeNull();
    // The run wrote its real steps, in order (the fake model is quicker than the 2 s poll, so the list is read back).
    const { data: run } = await admin().from("cmo_runs").select("steps").eq("user_id", user.id).eq("kind", "onboard").single();
    // `research` reads what people say about the founder's subjects after the documents are saved (2026-12-12).
    expect(run!.steps).toEqual(["site", "product", "strategy", "competitors", "post_plan", "brand", "research", "pillars"].map((id) => ({ id, status: "done" })));
    // The answers reached the Post plan the planner reads.
    const { data: plan } = await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "post_plan").single();
    expect((plan!.body as { channels?: string[] }).channels).toEqual(["x", "linkedin"]);
    const { data: strategy } = await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "strategy").single();
    expect((strategy!.body as { icp?: string }).icp).toBe("Freelance designers who invoice monthly");
    const { data: product } = await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "product").single();
    expect((product!.body as { category?: string }).category).toBe("Bookkeeping");
    // With a plan (the trial's webhook), the app opens, and Today opens with the strategy to read.
    expect((await admin().from("profiles").update({ plan: "starter" }).eq("id", user.id)).error).toBeNull();
    await page.goto("/app");
    await expect(page.getByTestId("approval-queue").getByTestId("feed-row").filter({ hasText: "Ready to read: your marketing strategy" })).toBeVisible();
  });
}

test("a run that fails comes back to the lines the founder corrected", async ({ page }) => {
  const user = await newFounder();
  await signIn(page, user);
  await page.route("**/api/v1/cmo/onboarding", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "We could not write your plan. Try again in a minute." }) }) : route.continue()));
  await page.goto("/app/setup?site=paylane.test");
  const confirm = page.getByTestId("confirm-business");
  await confirm.getByLabel("Customers").fill("Studios that bill by the hour");
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await expect(confirm.getByLabel("Customers")).toHaveValue("Studios that bill by the hour");
});

test("Skip hides the questions and saves nothing", async ({ page }) => {
  test.setTimeout(240_000);
  const user = await newFounder();
  await signIn(page, user);
  await page.goto("/app/setup?site=paylane.test");
  await page.getByTestId("confirm-business").getByRole("button", { name: "Confirm" }).click();
  await page.getByTestId("setup-questions").getByRole("button", { name: "Skip" }).click();
  await expect(page.getByTestId("setup-questions")).toHaveCount(0);
  const { data: profile } = await admin().from("profiles").select("x_handle, post_platforms, heard_from").eq("id", user.id).single();
  expect(profile).toEqual({ x_handle: null, post_platforms: null, heard_from: null });
  await expect(page.getByTestId("setup-tour")).toBeVisible({ timeout: 180_000 });
});

test("on the tour, any other page sends the founder back to Setup", async ({ page }) => {
  const user = await newFounder();
  await signIn(page, user);
  // Documents exist (the run ended), the tour is not finished, and there is no plan.
  expect((await admin().from("marketing_documents").insert({ user_id: user.id, kind: "product", version: 1, created_by: "agent", body: { name: "Paylane", one_liner: "Invoices that chase themselves." } })).error).toBeNull();
  await page.goto("/app/agents/x");
  await expect(page).toHaveURL(/\/app\/setup$/);
  await expect(page.getByTestId("setup-tour")).toBeVisible();
  await expect(page.getByTestId("tour-one_liner")).toHaveValue("Invoices that chase themselves.");
});
