import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ONBOARDING_DOCUMENT } from "./ui-v2-seed";

/**
 * The hard paywall (owner, 2026-11-30): a founder without a plan who finished the tour sees the trial offer and the
 * landing page's pricing on the 3-month plan. What the free scan found was the other half of this until 2026-12-18.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

async function unpaidFounder(tag: string) {
  const db = admin();
  const email = `e2e-paywall-${tag}-${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw new Error(created.error.message);
  const userId = created.data.user!.id;
  const docs = await db.from("marketing_documents").insert({ user_id: userId, ...ONBOARDING_DOCUMENT });
  if (docs.error) throw new Error(`could not seed a document: ${docs.error.message}`);
  const done = await db.from("profiles").update({ setup_done_at: new Date().toISOString() }).eq("id", userId);
  if (done.error) throw new Error(`could not finish the tour: ${done.error.message}`);
  return { db, user: { email, password, id: userId } };
}

// The two tests that showed what the free Sales scan found went with the scan (2026-12-18). The paywall now sells
// the plan with the founder's own first drafts; the pricing test below is what is left here.

test("the landing page's pricing opens on the 3 months", async ({ page }) => {
  await page.goto("/#pricing");
  const pricing = page.locator("#pricing");
  await expect(pricing.getByRole("radio", { name: /3 months/ })).toHaveAttribute("aria-checked", "true");
  await expect(pricing).toContainText("Billed $147 every 3 months");
  await pricing.scrollIntoViewIfNeeded();
  await pricing.screenshot({ path: "test-results/landing-pricing-1440.png" });
});
