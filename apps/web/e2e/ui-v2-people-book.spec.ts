import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { signIn, state } from "./helpers";

/** The People tab: everyone in one list with one next step each, and businesses the founder pastes in. No search runs. */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

test("the list shows whose turn it is, and pasted businesses join it", async ({ page }) => {
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const user: E2EUser = { email: `people-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  expect(created.error).toBeNull();
  user.id = created.data.user!.id;
  const must = async (run: PromiseLike<{ error: { message: string } | null }>) => expect((await run).error).toBeNull();
  await must(db.from("profiles").update({ plan: "starter", timezone: "UTC" }).eq("id", user.id));
  await must(db.from("credit_ledger").insert({ user_id: user.id, delta: 10_000, reason: "E2E top-up" }));
  const person = { user_id: user.id, source: "maps", email_label: "sure", checked_at: new Date().toISOString() };
  await must(db.from("outreach_people").insert([
    { ...person, site: "ready.test", name: "Ready Vets", email: "hi@ready.test", state: "waiting", draft_subject: "Booking online", draft_body: "Hi,\n\nA short first email.", draft_at: new Date().toISOString() },
    { ...person, site: "no.test", name: "No Thanks", email: "hi@no.test", state: "declined" },
  ]));

  await signIn(page, user);
  await page.goto("/app/agents/email/people");
  const rows = page.getByTestId("people-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("First email ready");
  await expect(rows.first().getByTestId("people-next")).toHaveText("Read and send");

  await page.getByTestId("people-add").click();
  await page.getByTestId("people-paste").fill("https://www.bakery.test/menu\nready.test");
  await expect(page.getByTestId("people-price")).toContainText("Up to 0.10 credits");
  await page.getByTestId("people-add-submit").click();
  await expect(page.getByTestId("people-added")).toContainText("Already on your list");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(rows).toHaveCount(3);

  await page.getByTestId("people-search").fill("bakery");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Finding a working address");
});
