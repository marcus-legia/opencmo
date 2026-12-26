import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import type { E2EUser } from "./global-setup";
import { sidewaysOverflow, signIn, state } from "./helpers";
import { ONBOARDING_DOCUMENT, UNITS, givePlan } from "./ui-v2-seed";

/**
 * Credits as the founder sees them (owner, 2026-12-23): the balance in the top bar, Billing with what it was spent on and
 * what each thing costs, out of credits without locking anything they can read, and demo mode before the first top-up.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

function admin() {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
}

/** A founder past Setup, on the free plan. */
async function founder(): Promise<E2EUser> {
  const db = admin();
  const user: E2EUser = { email: `usage-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  if (created.error) throw new Error(`Could not create a founder: ${created.error.message}`);
  user.id = created.data.user!.id;
  const doc = await db.from("marketing_documents").insert({ user_id: user.id, ...ONBOARDING_DOCUMENT });
  if (doc.error) throw new Error(`Could not seed a document: ${doc.error.message}`);
  return user;
}

const must = (r: { error: { message: string } | null }, what: string) => {
  if (r.error) throw new Error(`Could not seed ${what}: ${r.error.message}`);
};

/** A founder who topped up $10, with `used` credits spent on a week's plan. */
async function toppedUp(used: number): Promise<E2EUser> {
  const user = await founder();
  await givePlan(admin(), user.id, 10);
  must(await admin().from("credit_ledger").insert({ user_id: user.id, delta: -used * UNITS, reason: "cmo hold: plan_week", ref_kind: "cmo_run", ref_id: randomUUID() }), "the usage");
  return user;
}

test("the balance is in the bar, and Billing says what it paid for and what things cost", async ({ page }) => {
  await signIn(page, await toppedUp(2.5));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app");
  const chip = page.getByRole("banner").getByTestId("credits-chip");
  await expect(chip).toContainText("7.5");
  await chip.click();
  await expect(page).toHaveURL(/\/app\/billing/);
  await expect(page.getByTestId("billing-balance")).toHaveText(/^7\.50?$/);
  await expect(page.getByTestId("billing-history")).toContainText("Credits added");
  await expect(page.getByTestId("billing-prices")).toBeVisible();
  // Never a price per person found or per email.
  await expect(page.getByTestId("billing-prices")).not.toContainText(/per (lead|person|email)/i);
  await page.screenshot({ path: "test-results/billing-1440.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId("billing-balance")).toBeVisible();
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `billing @ 390: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/billing-390.png", fullPage: true });
});

test("out of credits: the app stays open, says so, and Add credits is one press away", async ({ page }) => {
  await signIn(page, await toppedUp(10));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page.getByTestId("demo-bar")).toHaveCount(0);
  const out = page.getByTestId("credits-out");
  await expect(out).toContainText("You're out of credits. Your work is safe.");
  await out.getByRole("button", { name: "Add credits" }).click();
  await expect(page.getByTestId("add-credits").getByTestId("topup-10")).toBeVisible();
  await page.screenshot({ path: "test-results/out-of-credits-390.png" });
});

test("demo mode on Billing: what it takes to start, and the four amounts", async ({ page }) => {
  await signIn(page, await founder());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/billing");
  await expect(page.getByTestId("demo-bar")).toBeVisible();
  await expect(page.getByTestId("billing")).toContainText("Just $10 to start. No subscription.");
  await expect(page.getByRole("banner").getByTestId("credits-chip")).toHaveCount(0);
  await page.getByTestId("billing-add").click();
  for (const dollars of [10, 20, 50, 100]) await expect(page.getByTestId(`topup-${dollars}`)).toBeVisible();
});

test("an account that never paid sees its deletion date in the last month, and not before", async ({ page }) => {
  await signIn(page, await founder());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/billing");
  // New today: the real date is a year away.
  await expect(page.getByTestId("demo-bar")).toContainText("Demo mode.");
  await expect(page.getByTestId("deletion-notice")).toHaveCount(0);

  const date = new Date(Date.now() + 20 * 86_400_000).toISOString();
  await page.route("**/api/v1/account/retention", (route) => route.fulfill({ json: { paid: false, delete_after: date } }));
  await page.reload();
  await expect(page.getByTestId("deletion-notice")).toContainText(/This account is deleted on \w+ \d+, \d{4}\. Add credits to keep it\./);
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, overflow.culprits.join("; ")).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/deletion-notice-390.png" });
});

test("payments are listed, and automatic top-ups turn on with three numbers and off with one press", async ({ page }) => {
  const db = admin();
  const user = await founder();
  // As after Creem allows saved cards for the store.
  must(await db.from("billing_catalog").update({ saves_card_since: new Date(Date.now() - 3_600_000).toISOString() }).eq("kind", "pack").eq("on_sale", true), "the saved cards");
  const product = await db.from("billing_catalog").select("creem_product_id").eq("slug", "topup-20").single();
  must(product, "the product");
  const id = randomUUID();
  must(
    await db.rpc("process_creem_event", {
      p_event_id: `evt_${id}`,
      p_event_type: "checkout.completed",
      p_event_at: new Date().toISOString(),
      p_object: {
        customer: { id: `cus_${id}`, email: user.email },
        product: { id: product.data!.creem_product_id },
        metadata: { user_id: user.id },
        order: { id: `ord_${id}`, transaction: `tran_${id}`, amount_paid: 2160, currency: "USD" },
      },
    }),
    "the payment",
  );

  await signIn(page, user);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/billing?paid=1");
  await expect(page.getByTestId("billing-arrival")).toHaveText("Your credits are here.");
  await expect(page.getByTestId("billing-payments")).toContainText("$21.60");
  await expect(page.getByTestId("billing-payments")).toContainText("keeps your card");
  const auto = page.getByTestId("auto-topup");
  await expect(auto).toHaveAttribute("data-state", "off");
  await auto.getByLabel("When credits go under").fill("8");
  await auto.getByLabel("At most, each month").fill("10");
  await expect(auto.getByTestId("auto-topup-terms")).toHaveText("Choose a monthly limit from $20 to $2,000.");
  await expect(auto.getByRole("button", { name: "Turn on automatic top-ups" })).toBeDisabled();
  await auto.getByLabel("At most, each month").fill("60");
  await expect(auto.getByTestId("auto-topup-terms")).toContainText("Each time your credits go under $8, Creem charges your saved card $20");
  await page.screenshot({ path: "test-results/auto-topup-form-1440.png", fullPage: true });
  await auto.getByRole("button", { name: "Turn on automatic top-ups" }).click();
  await expect(auto).toHaveAttribute("data-state", "on");
  await expect(auto).toContainText("Under $8, add $20 from your saved card.");
  await expect(auto.getByTestId("auto-topup-month")).toHaveText("$0 of $60 used this month.");

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, overflow.culprits.join("; ")).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/auto-topup-on-390.png", fullPage: true });
  await auto.getByRole("button", { name: "Turn off" }).click();
  await expect(auto).toHaveAttribute("data-state", "off");
});
