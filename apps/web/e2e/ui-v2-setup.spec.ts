import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { sidewaysOverflow, signIn, state } from "./helpers";

/**
 * Setup is one step (owner, 2026-12-22): the website, the lines Ferreto read to confirm, then the Feed, which shows each
 * part as it ends. With the fake model (`OPENCMO_AGENT_FAKE=1`) and a `.test` website. An account that never topped up
 * ends in demo mode: its own data, and every button leads to Add credits. Screenshots: `test-results/setup-*.png`.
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
  test(`at ${width} px: website, confirm, the feed fills in, demo mode`, async ({ page }) => {
    test.setTimeout(240_000);
    const user = await newFounder();
    const theme = width === 1280 ? "light" : "dark";
    await page.emulateMedia({ colorScheme: theme });
    await signIn(page, user);
    await page.setViewportSize({ width, height: 900 });
    // `?site=` from the landing starts reading at once: no website form.
    await page.goto("/app/setup?site=paylane.test");
    await expect(page.getByRole("heading", { name: "Start with your website." })).toHaveCount(0);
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

    // Straight to the Feed, while the run still works; its card goes when nothing it started is running.
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("v2-dashboard")).toBeVisible();
    await expect.poll(async () => (await admin().from("cmo_runs").select("status").eq("user_id", user.id).eq("kind", "onboard").single()).data?.status, { timeout: 60_000 }).toBe("done");
    // The run wrote its real steps, in order (the fake model is quicker than the first poll, so the list is read back).
    const { data: run } = await admin().from("cmo_runs").select("steps").eq("user_id", user.id).eq("kind", "onboard").single();
    expect(run!.steps).toEqual(["site", "product", "strategy", "competitors", "post_plan", "brand", "research", "pillars"].map((id) => ({ id, status: "done" })));

    // What the founder corrected is what Ferreto works from.
    const doc = async (kind: string) => (await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", kind).single()).data!.body as Record<string, unknown>;
    expect((await doc("strategy")).icp).toBe("Freelance designers who invoice monthly");
    expect((await doc("product")).category).toBe("Bookkeeping");

    // Demo mode: the bar on every page, no trial, and the page fits the screen.
    const bar = page.getByTestId("demo-bar");
    await expect(bar).toContainText("Demo mode. This is your real data. Add credits to use it.");
    await expect(page.getByText(/free trial/i)).toHaveCount(0);
    await page.goto("/app/agents/x");
    await expect(bar).toBeVisible();
    await page.goto("/app");
    // Inside <main>: while the page streams, a second copy of the feed can sit outside it for a moment.
    await expect(page.getByRole("main").getByTestId("approval-queue")).toBeVisible();
    const overflow = await sidewaysOverflow(page);
    expect(overflow.width, overflow.culprits.join("; ")).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `test-results/setup-feed-${width}-${theme}.png` });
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
