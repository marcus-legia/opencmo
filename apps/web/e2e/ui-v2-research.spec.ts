import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { sidewaysOverflow, signIn, state } from "./helpers";
import { ONBOARDING_DOCUMENT, givePlan } from "./ui-v2-seed";

/**
 * Research (wave 3, C5): competitors added by website (read with the site reader; a `.test` host is its e2e fake),
 * shown with their site, price and offer; the left panel lists them; Remove asks first. Below it, the watch (2026-12-27):
 * their customers worth writing to, what changed, agencies behind the founder's own list, and notes on a person.
 * Screenshots: `test-results/research-*.png`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test("add a competitor by website, see it in Research and the left panel, remove it", async ({ page }) => {
  test.setTimeout(120_000);
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const email = `e2e-research-${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw new Error(created.error.message);
  const userId = created.data.user!.id;
  await givePlan(db, userId);
  expect((await db.from("marketing_documents").insert({ user_id: userId, ...ONBOARDING_DOCUMENT })).error).toBeNull();

  await signIn(page, { email, password, id: userId });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/research");
  await expect(page.getByRole("heading", { level: 1, name: "Competitors" })).toBeVisible();
  // Before any is kept: the ones the Competitors document names, or "No competitors yet" when it names none.
  await expect(page.getByTestId("research-named").or(page.getByTestId("research-empty"))).toBeVisible();

  await page.getByLabel("Add one").fill("chaser.test");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const card = page.getByTestId("research-competitor");
  await expect(card).toHaveCount(1);
  // The fake site's title is "chaser: invoicing that chases late payments"; its price line says "$12 a month".
  await expect(card).toContainText("chaser");
  await expect(card).toContainText("chaser.test");
  await expect(card).toContainText("$12 a month");
  await expect(card).toContainText("Invoicing for freelancers that sends the reminders for you");
  await expect(card).toContainText("0 customers");
  const { data: row } = await db.from("competitors").select("site, added_via").eq("user_id", userId).single();
  expect(row).toEqual({ site: "chaser.test", added_via: "url" });

  await page.reload();
  await expect(page.getByTestId("context-competitors")).toContainText("chaser");
  await page.screenshot({ path: "test-results/research-1440.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/research-390.png", fullPage: true });

  page.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Remove" }).click();
  // Before any is kept: the ones the Competitors document names, or "No competitors yet" when it names none.
  await expect(page.getByTestId("research-named").or(page.getByTestId("research-empty"))).toBeVisible();
  const { count } = await db.from("competitors").select("id", { count: "exact", head: true }).eq("user_id", userId);
  expect(count).toBe(0);
});

test("the watch: who is worth writing to, what changed, agencies behind the list, and a note on a person", async ({ page }) => {
  test.setTimeout(120_000);
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const email = `e2e-watch-${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw new Error(created.error.message);
  const userId = created.data.user!.id;
  const must = <T,>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
    if (r.error) throw new Error(r.error.message);
    return r.data as NonNullable<T>;
  };
  must(await db.from("marketing_documents").insert({ user_id: userId, ...ONBOARDING_DOCUMENT }));
  must(await db.from("outreach_settings").upsert({ user_id: userId }));
  must(await db.from("outreach_zones").insert({ user_id: userId, who: "Local businesses", why: "They need a website", plans: [{ source: "maps", query: "dentist", enabled: true }], position: 1 }));
  const [north, bright] = must(
    await db.from("competitors").insert([
      { user_id: userId, site: "northstudio.test", name: "North Studio", price: "From $900 a month", offer: "Websites and local SEO for restaurants and clinics." },
      { user_id: userId, site: "brightlocal.test", name: "Bright & Local", price: "$1,500 per website", offer: "Web design for family businesses." },
    ]).select("id"),
  );
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const customer = (c: { id: string }, name: string, site: string, over: Record<string, unknown>) => ({
    user_id: userId, competitor_id: c.id, key: site, name, site, how: "linked", evidence: "Linked from their customer page", evidence_url: `https://${site}/`, read_at: ago(1), signals: [], email: null, gone_at: null, next_read_at: new Date(Date.now() + 86_400_000).toISOString(), ...over,
  });
  must(await db.from("competitor_customers").insert([
    customer(north!, "Harbour Dental", "harbourdental.test", { how: "credit", evidence: "Website by North Studio", email: "hello@harbourdental.test", gone_at: ago(2), signals: [{ id: "old_footer", year: 2022 }, { id: "not_mobile" }] }),
    customer(north!, "Golden Crust Bakery", "goldencrust.test", { how: "credit", evidence: "Website by North Studio", email: "ana@goldencrust.test", signals: [{ id: "not_mobile" }, { id: "no_description" }] }),
    customer(bright!, "Oakwood Vets", "oakwoodvets.test", { how: "case_study", email: "team@oakwoodvets.test", signals: [{ id: "old_footer", year: 2021 }] }),
    customer(bright!, "Riverside Gym", "riversidegym.test", { signals: [{ id: "no_https" }] }),
    customer(bright!, "Elm Street Cafe", "elmstreet.test", {}),
  ]));
  must(await db.from("competitor_pages").insert([
    { user_id: userId, competitor_id: north!.id, url: "https://northstudio.test/", first_read_at: ago(9), last_read_at: ago(1), next_read_at: ago(-6) },
    { user_id: userId, competitor_id: bright!.id, url: "https://brightlocal.test/", first_read_at: ago(9), last_read_at: ago(2), next_read_at: ago(-5) },
  ]));
  must(await db.from("competitor_events").insert([
    { user_id: userId, competitor_id: north!.id, kind: "credit_gone", url: "https://harbourdental.test/", text: "harbourdental.test no longer names North Studio. It used to say: Website by North Studio", site: "harbourdental.test", created_at: ago(2) },
    { user_id: userId, competitor_id: north!.id, kind: "price", url: "https://northstudio.test/pricing", text: "From $900 a month", created_at: ago(3) },
    { user_id: userId, competitor_id: bright!.id, kind: "new_customer", url: "https://brightlocal.test/work", text: "Oakwood Vets: Has a story on their site", site: "oakwoodvets.test", created_at: ago(5) },
  ]));
  must(await db.from("site_makers").insert(["cafe.test", "florist.test"].map((site) => ({ user_id: userId, site, maker_site: "pixelandco.test", maker_name: "Pixel & Co", evidence: "Site by Pixel & Co", next_read_at: ago(-20) }))));
  const person = must(await db.from("outreach_people").insert({ user_id: userId, source: "maps", site: "cafe.test", name: "Corner Cafe", email: "hi@cafe.test", email_label: "sure", checked_at: ago(5), state: "replied", replied_at: ago(1) }).select("id").single());
  must(await db.from("outreach_messages").insert({ user_id: userId, person_id: person.id, kind: "first", zernio_account_id: "fake-gmail", to_email: "hi@cafe.test", subject: "Your booking page", body: "Hello, a question about bookings.", status: "sent", sent_at: ago(3) }));

  // Demo mode: the page says what it would do, and shows none of it.
  await signIn(page, { email, password, id: userId });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/research");
  await expect(page.getByTestId("watch-locked")).toBeVisible();
  await expect(page.getByTestId("watch-worth")).toHaveCount(0);

  await givePlan(db, userId);
  await page.reload();
  const rows = page.getByTestId("watch-customer");
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("Harbour Dental");
  await expect(rows.first()).toContainText("no longer names North Studio");
  await expect(page.getByTestId("watch-worth")).not.toContainText("Elm Street Cafe");
  await expect(page.getByTestId("watch-worth")).toContainText("Adding one costs up to");
  await expect(page.getByTestId("watch-change")).toHaveCount(3);
  await expect(page.getByTestId("watch-idea")).toContainText("Pixel & Co");
  await page.screenshot({ path: "test-results/research-watch-1440.png", fullPage: true });

  await rows.first().getByRole("button", { name: "Add to my list" }).click();
  await expect(rows.last()).toContainText("On your list");
  expect(must(await db.from("outreach_people").select("state, source, email, signal").eq("user_id", userId).eq("site", "harbourdental.test").single())).toEqual({
    state: "checking", source: "founder", email: "hello@harbourdental.test", signal: "Seen on their website: footer still says 2022, not set up for phones.",
  });
  await page.getByRole("button", { name: "Hide Oakwood Vets" }).click();
  await expect(rows).toHaveCount(3);
  await page.getByRole("button", { name: "Hide Pixel & Co" }).click();
  await expect(page.getByTestId("watch-ideas")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await sidewaysOverflow(page);
  expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/research-watch-390.png", fullPage: true });

  // A note on someone who wrote back.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/agents/email/replies");
  const notes = page.getByTestId("person-notes");
  await notes.getByLabel(/^Notes/).fill("Wants online bookings before March.");
  await notes.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("person-note")).toContainText("Wants online bookings before March.");
  await page.screenshot({ path: "test-results/person-notes-1440.png" });
  await page.reload();
  await expect(page.getByTestId("person-note")).toHaveCount(1);
  await page.goto("/app/agents/email/people");
  await page.getByTestId("people-row").filter({ hasText: "Corner Cafe" }).getByRole("button").first().click();
  await expect(page.getByTestId("people-sheet").getByTestId("person-note")).toContainText("Wants online bookings");
  await page.screenshot({ path: "test-results/people-notes-1440.png", animations: "disabled" });
  await page.getByRole("button", { name: "Remove note" }).click();
  await expect(page.getByTestId("person-note")).toHaveCount(0);
  expect(must(await db.from("outreach_notes").select("id").eq("user_id", userId))).toEqual([]);
});
