import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { sidewaysOverflow, signIn, state } from "./helpers";
import { givePlan } from "./ui-v2-seed";

/**
 * Your business (wave 3, C3): the five documents on one page, Strategy's where they ask and this week, the Brand's voice
 * samples and look, a sample pasted and saved as a new version, and "Read my website again" asking before it writes over
 * the founder's edits. Screenshots: `test-results/business-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

async function founderWithDocuments() {
  const db = admin();
  const email = `e2e-business-${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw new Error(created.error.message);
  const userId = created.data.user!.id;
  await givePlan(db, userId);
  const docs = [
    { kind: "product", created_by: "agent", body: { name: "Dunly", category: "SaaS", one_liner: "Sends the invoice reminders for you.", description: "", audience: "Freelancers", problems: ["Clients pay late"], features: ["Reminder schedules"], pricing: "$12/month" } },
    { kind: "strategy", created_by: "user", body: { icp: "A freelancer with 5 to 30 clients", pains: ["Chasing the same client for weeks"], where_they_ask: ["r/freelance", "Ask HN"], positioning: "The reminder tool that runs on its own.", value_props: [], this_week: "Reply to people asking about late payment." } },
    { kind: "competitors", created_by: "agent", body: { competitors: [{ name: "Bonsai", website: "https://hellobonsai.com", difference: "A full suite; reminders are one feature." }] } },
    { kind: "post_plan", created_by: "agent", body: { topics: ["Chasing late invoices"], channels: ["x", "linkedin"], rhythm: "Three posts a week." } },
    { kind: "brand", created_by: "agent", body: { voice: "Plain and short.", voice_samples: [], intro_line: "I built Dunly.", avoid: ["seamless"], look: { logo_url: "https://dunly.test/logo.svg", colors: ["#2F3C9E", "#E0662D"], font: "Inter", screenshots: [], image_styles: ["Screenshot + one line"] } } },
  ];
  const { error } = await db.from("marketing_documents").insert(docs.map((d) => ({ user_id: userId, version: 1, ...d })));
  if (error) throw new Error(`could not seed the documents: ${error.message}`);
  // The site the documents were drafted from: "Read my website again" reads it.
  await db.from("cmo_runs").insert({ user_id: userId, kind: "onboard", status: "done", input: { site: "dunly.test" } });
  return { email, password, id: userId };
}

test("Your business: five documents, Brand voice and look, a pasted sample, and Read my website again asks first", async ({ page }) => {
  test.setTimeout(120_000);
  const user = await founderWithDocuments();
  await signIn(page, user);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The Context column's card opens the page.
  await page.goto("/app");
  await page.getByRole("complementary", { name: "Context" }).getByTestId("context-documents").click();
  await expect(page).toHaveURL(/\/app\/business$/);
  const nav = page.getByRole("navigation", { name: "Documents" });
  await expect(nav.getByTestId("business-doc")).toHaveText([/^Product/, /^Strategy/, /^Competitors/, /^Brand/]);
  await expect(page.getByRole("heading", { level: 1, name: "Product" })).toBeVisible();

  await nav.getByRole("button", { name: /^Strategy/ }).click();
  await expect(page).toHaveURL(/\/app\/business\?d=strategy$/);
  const fields = page.getByTestId("business-fields");
  await expect(fields).toContainText("Where they ask");
  await expect(fields).toContainText("r/freelance");
  await expect(fields).toContainText("Reply to people asking about late payment.");

  await nav.getByRole("button", { name: /^Brand/ }).click();
  await expect(fields).toContainText("Voice · your writing samples");
  await expect(page.getByTestId("brand-colors")).toContainText("#2F3C9E");
  await expect(page.getByTestId("brand-preview")).toContainText("Dunly");
  await page.screenshot({ path: "test-results/business-brand-1440.png", fullPage: true });

  // Paste a sample: one box per sample, saved as a new version.
  await page.getByTestId("v2-business").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("brand-samples").getByLabel("Sample 1").fill("Put the date on the invoice, not in the email.\nClients read invoices.");
  await page.getByTestId("v2-business").getByRole("button", { name: "Save", exact: true }).click();
  await expect(fields).toContainText("Put the date on the invoice, not in the email.");
  const { data: brand } = await admin().from("marketing_documents_latest").select("version, created_by, body").eq("user_id", user.id).eq("kind", "brand").single();
  expect(brand!.version).toBe(2);
  expect(brand!.created_by).toBe("user");
  expect((brand!.body as { voice_samples: string[] }).voice_samples).toEqual(["Put the date on the invoice, not in the email.\nClients read invoices."]);

  // Reading the site again shows what was read and names the documents the founder edited; nothing is written before Confirm.
  await nav.getByRole("button", { name: "Read my website again" }).click();
  const confirm = page.getByTestId("confirm-business");
  await expect(confirm.getByRole("heading", { name: "Does this look right?" })).toBeVisible();
  await expect(confirm).toContainText("This replaces your edits to Strategy and Brand.");
  await page.screenshot({ path: "test-results/business-confirm.png" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  const { count } = await admin().from("cmo_runs").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("kind", "onboard");
  expect(count).toBe(1);

  // The chat's "read my website again" opens this page with the site: the same panel, and Confirm writes the documents.
  // Another website than the one on file is named and waits for a click: a link alone reads nothing.
  await page.goto("/app/business?scan=paylane.test");
  const ask = page.getByTestId("rescan-ask");
  await expect(ask).toContainText("paylane.test");
  await expect(ask).toContainText("Your documents come from dunly.test.");
  await expect(confirm).toHaveCount(0);
  await ask.getByRole("button", { name: "Read it" }).click();
  await expect(confirm).toContainText("From paylane.test");
  await expect(confirm.getByLabel("Business", { exact: true })).toHaveValue("paylane");
  await expect(page).toHaveURL(/\/app\/business$/);
  await confirm.getByLabel("Customers").fill("Studios that bill by the hour");
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByTestId("rescan-status")).toHaveCount(0, { timeout: 60_000 });
  const { data: strategy } = await admin().from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "strategy").single();
  expect((strategy!.body as { icp: string }).icp).toBe("Studios that bill by the hour");

  // On What to write, the page shows the pillars just written, not the ones it opened with.
  await admin().from("marketing_documents").insert({ user_id: user.id, kind: "post_plan", version: 90, created_by: "agent", body: { topics: ["Old subject"], channels: ["x"], rhythm: "", content_plan: "", pillars: [{ name: "Old subject", promise: "Old", standing: "", proof: "reasoned", evidence: ["An old line"], formats: [], quotes: ["“old words” (r/old)"], sources: [] }] } });
  await page.goto("/app/business?d=post_plan");
  const written = page.getByTestId("v2-plan");
  await expect(written.getByText("Old subject").or(written.locator('input[value="Old subject"]')).first()).toBeVisible();
  await nav.getByRole("button", { name: "Read my website again" }).click();
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("rescan-status")).toHaveCount(0, { timeout: 60_000 });
  await expect(written.getByText("Old subject").or(written.locator('input[value="Old subject"]'))).toHaveCount(0);
  await expect(written.getByTestId("plan-pillar").first()).toBeVisible();
  // The words and the link behind each idea are in the Library.
  await page.goto("/app/library");
  await expect(page.getByTestId("ingredient-shelf").first()).toContainText("I put this off until it cost me");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/business?d=brand");
  await expect(page.getByRole("heading", { level: 1, name: "Brand" })).toBeVisible();
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/business-brand-390.png", fullPage: true });
});
