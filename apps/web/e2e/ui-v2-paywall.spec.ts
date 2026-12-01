import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";
import { ONBOARDING_DOCUMENT } from "./ui-v2-seed";

/**
 * The hard paywall (owner, 2026-11-30): a founder without a plan who finished the tour sees what the sample scan found,
 * two people whole and the rest as a count, the first post whole and the others locked, and the trial offer; a scan
 * that found no one offers one more look. Seeded as the scan and the drafter store them.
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

async function sampleScan(db: ReturnType<typeof admin>, userId: string, output: Record<string, unknown>) {
  const now = new Date().toISOString();
  const run = await db
    .from("cmo_runs")
    .insert({ user_id: userId, kind: "sales_scan", status: "done", credits: 0, input: {}, output: { free: true, ...output }, finished_at: now })
    .select("id")
    .single();
  if (run.error) throw new Error(`could not seed the scan: ${run.error.message}`);
  return run.data.id as string;
}

test("people found: two shown with their words, the rest counted; one post whole, the others locked", async ({ page }) => {
  const { db, user } = await unpaidFounder("found");
  const runId = await sampleScan(db, user.id, { cards: 3, platforms: ["reddit", "hn"], failed: [], queries: ["late invoices"], scanned: 30, verdict: "found" });
  const now = new Date().toISOString();
  const pain = (evidence: string) => [{ label: "Pain", points: 30, evidence }];
  const rows = [
    { url: "https://www.reddit.com/r/SaaS/comments/e2epw1/late/", platform: "reddit", community: "SaaS", title: "Clients pay me 60 days late", author: "u/pw_one", score: 82, score_parts: pain("I chase every client by hand") },
    { url: "https://news.ycombinator.com/item?id=4242101", platform: "hn", community: "Ask HN", title: "Ask HN: how do you chase invoices?", author: "pw_two", score: 71, score_parts: pain("Net 30 becomes net 60") },
    { url: "https://www.reddit.com/r/freelance/comments/e2epw3/hidden/", platform: "reddit", community: "freelance", title: "The third thread stays locked", author: "u/pw_three", score: 64, score_parts: pain("hidden quote") },
  ];
  const opps = await db.from("opportunities").insert(rows.map((r) => ({ ...r, user_id: user.id, run_id: runId, posted_at: now, reply: "", rule: "no_product_mention" })));
  if (opps.error) throw new Error(`could not seed the threads: ${opps.error.message}`);
  const long = "The second post has a first line that runs well past the seventy characters the paywall shows\nand a body that stays locked.";
  const items = await db.from("content_items").insert([
    { user_id: user.id, department: "post", platform: "X", day: now.slice(0, 10), idea: "First", status: "in_review", body: { text: "The first post, shown whole." } },
    { user_id: user.id, department: "post", platform: "LinkedIn", day: now.slice(0, 10), idea: "Second", status: "in_review", body: { text: long } },
  ]);
  if (items.error) throw new Error(`could not seed the posts: ${items.error.message}`);

  await signIn(page, user);
  await page.goto("/app/sales");
  const paywall = page.getByTestId("paywall");
  await expect(paywall.getByRole("heading", { level: 1 })).toContainText("We found 3 people");
  await expect(page.getByTestId("paywall-person")).toHaveCount(2);
  await expect(paywall).toContainText("I chase every client by hand");
  await expect(page.getByTestId("paywall-locked-people")).toContainText("1 more person");
  await expect(paywall).not.toContainText("hidden quote");
  await expect(page.getByTestId("paywall-post")).toContainText("The first post, shown whole.");
  await expect(page.getByTestId("paywall-post-locked")).not.toContainText("stays locked");
  await expect(page.getByRole("button", { name: "Start 3-day free trial" }).first()).toBeVisible();
  // The 3 months open first, as the best offer: $49 a month, billed $147 every 3 months (owner, 2026-12-01).
  const offer = page.getByTestId("offer-card");
  await expect(offer.getByRole("radio", { name: /3 months/ })).toHaveAttribute("aria-checked", "true");
  await expect(offer.getByRole("radio", { name: /3 months/ }).getByTestId("offer-best")).toHaveText("Best offer");
  await expect(page.getByTestId("offer-note")).toContainText("Customers come in the 3rd month, NOT the first.");
  await expect(offer).toContainText("$49");
  // The charge is stated next to the button, not under the price (owner, 2026-12-01).
  await expect(page.getByTestId("offer-fineprint")).toContainText("you pay $147 for 3 months");
  await page.screenshot({ path: "test-results/paywall-found-1440.png", fullPage: true });
  await offer.getByRole("radio", { name: /Monthly/ }).click();
  await expect(offer).toContainText("Billed monthly · 3 months saves $60");
  await expect(page.getByTestId("offer-note")).toHaveCount(0);
  await expect(page.getByTestId("offer-fineprint")).toContainText("you pay $69 for the month");
  await page.screenshot({ path: "test-results/paywall-monthly-1440.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await offer.getByRole("radio", { name: /3 months/ }).click();
  await offer.scrollIntoViewIfNeeded();
  await offer.screenshot({ path: "test-results/paywall-offer-390.png" });
});

test("no one found: one more look, then the scan runs", async ({ page }) => {
  const { db, user } = await unpaidFounder("none");
  await sampleScan(db, user.id, { cards: 0, platforms: ["reddit", "hn"], failed: ["reddit"], queries: ["late invoices"], scanned: 12, verdict: "none" });

  await signIn(page, user);
  await page.goto("/app");
  const retry = page.getByTestId("paywall-retry");
  await expect(retry).toContainText("No one asked in the last 30 days");
  const started = page.waitForResponse((r) => r.url().endsWith("/api/v1/cmo/runs") && r.request().method() === "POST");
  await retry.getByRole("button", { name: "Look again" }).click();
  expect((await started).status()).toBe(200);
  await expect(page.getByTestId("paywall").getByRole("heading", { level: 1 })).toContainText("still looking");
});

test("the landing page's pricing opens on the 3 months", async ({ page }) => {
  await page.goto("/#pricing");
  const pricing = page.locator("#pricing");
  await expect(pricing.getByRole("radio", { name: /3 months/ })).toHaveAttribute("aria-checked", "true");
  await expect(pricing).toContainText("Billed $147 every 3 months");
  await pricing.scrollIntoViewIfNeeded();
  await pricing.screenshot({ path: "test-results/landing-pricing-1440.png" });
});
