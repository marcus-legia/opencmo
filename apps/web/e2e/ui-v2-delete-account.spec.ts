import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import type { E2EUser } from "./global-setup";
import { sidewaysOverflow, signIn, state } from "./helpers";
import { ONBOARDING_DOCUMENT, givePlan } from "./ui-v2-seed";

/**
 * Delete my account (wave 4 C3): Settings › Account asks for the email typed back; the founder is deleted, signed
 * out, and the landing page says so in one line, in demo mode too (it is their data). The sign-in itself is gone afterwards. Screenshots: `test-results/delete-account-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

const must = (r: { error: { message: string } | null }, what: string) => {
  if (r.error) throw new Error(`Could not seed ${what}: ${r.error.message}`);
};

async function founder(paid: boolean): Promise<E2EUser> {
  const db = admin();
  const user: E2EUser = { email: `delete-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  if (created.error) throw new Error(created.error.message);
  user.id = created.data.user!.id;
  must(await db.from("marketing_documents").insert({ user_id: user.id, ...ONBOARDING_DOCUMENT }), "a document");
  if (paid) await givePlan(db, user.id);
  return user;
}

async function openDelete(page: import("@playwright/test").Page) {
  await page.goto("/app/settings");
  const card = page.getByTestId("settings-delete-account");
  await expect(card).toContainText("support@ferreto.io");
  await card.getByRole("button", { name: "Delete my account" }).click();
  return card;
}

test("a founder with credits is told they go, and a wrong address deletes nothing", async ({ page }) => {
  const user = await founder(true);
  await signIn(page, user);
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openDelete(page);
  await expect(card).toContainText("You lose the credits you have left.");
  await card.getByLabel(/to confirm/).fill("someone-else@test.local");
  await expect(card.getByRole("button", { name: "Delete my account" })).toBeDisabled();
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await card.screenshot({ path: "test-results/delete-account-390.png" });
  const { data } = await admin().auth.admin.getUserById(user.id);
  expect(data.user?.id).toBe(user.id);
});

test("a free account deletes itself: signed out, the landing page says so, the sign-in is gone", async ({ page }) => {
  const user = await founder(false);
  await signIn(page, user);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const card = await openDelete(page);
  await card.getByLabel(/to confirm/).fill(user.email.toUpperCase());
  await card.getByRole("button", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("account-deleted")).toHaveText("Your account is deleted. Thank you for trying Ferreto.");
  await page.screenshot({ path: "test-results/delete-account-landing-1440.png" });

  const db = admin();
  const { data } = await db.auth.admin.getUserById(user.id);
  expect(data.user ?? null).toBeNull();
  const { count } = await db.from("marketing_documents").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  expect(count).toBe(0);
  // The session went with it: the app sends the browser to sign in.
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login/);
});
