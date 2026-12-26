import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { sidewaysOverflow, signIn, state } from "./helpers";

/**
 * What the Email agent does is shown while it does it (owner, 2026-12-26), from the rows its jobs write: this test
 * writes those rows as the draft job does and reads the page. Nothing running means nothing shown.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

for (const width of [1280, 390]) {
  test(`at ${width} px: the first email is written in view, then the agent rests`, async ({ page }) => {
    test.setTimeout(120_000);
    // The same words and results without the movement.
    await page.emulateMedia({ reducedMotion: width === 390 ? "reduce" : "no-preference" });
    const { url, service } = state();
    const db = createClient(url, service, { auth: { persistSession: false } });
    const must = async <T,>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> => {
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return data;
    };
    const user: E2EUser = { email: `work-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
    const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
    user.id = created.data.user!.id;
    await must(db.from("profiles").update({ plan: "starter", timezone: "UTC" }).eq("id", user.id));
    await must(db.from("outreach_settings").upsert({ user_id: user.id, per_day: 30, status: "enough", status_detail: { found: 1 } }));
    // An account with no documents is sent to setup.
    await must(db.from("marketing_documents").insert({ user_id: user.id, kind: "product", version: 1, created_by: "agent", body: { name: "Founder Studio" } }));
    const zone = await must(db.from("outreach_zones").insert({ user_id: user.id, who: "Dental clinics", source: "maps", query: "dentist", plans: [{ source: "maps", query: "dentist", enabled: true }] }).select("id").single());
    const person = await must(db.from("outreach_people").insert({ user_id: user.id, zone_id: zone!.id, source: "maps", site: "harbor.test", name: "Harbor Dental", email: "hi@harbor.test", email_label: "sure", state: "waiting" }).select("id").single());
    const now = new Date().toISOString();
    const lease = new Date(Date.now() + 3_600_000).toISOString();
    const held = { user_id: user.id, status: "running", started_at: now, lease_until: lease, attempt: 1 };
    // Setup read the website and chose who to email; one post is still being written.
    const steps = ["site", "product", "strategy", "competitors", "post_plan", "brand", "research", "pillars"].map((id) => ({ id, status: "done" }));
    await must(db.from("cmo_runs").insert({ user_id: user.id, kind: "onboard", status: "done", steps, input: { site: "https://founder.test" }, finished_at: now }));
    await must(db.from("cmo_runs").insert({ user_id: user.id, kind: "outreach_zones", status: "done", finished_at: now }));
    const draft = await must(db.from("cmo_runs").insert({ ...held, kind: "outreach_draft", steps: [{ tool: "read", label: "Read Harbor Dental's website", status: "running" }] }).select("id").single());

    await signIn(page, user);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/app");
    const strip = page.getByTestId("email-work");
    await expect(strip).toContainText("Reading Harbor Dental's website");
    await expect(strip).toContainText("The last one for now.");
    await expect(page.getByTestId("work-scene")).toHaveAttribute("data-front", "email");
    await must(db.from("cmo_runs").update({ steps: [{ tool: "think", label: "Write to Harbor Dental", status: "running" }] }).eq("id", draft!.id));
    await expect(strip).toContainText("Writing to Harbor Dental");
    const overflow = await sidewaysOverflow(page);
    expect(overflow.width, overflow.culprits.join("; ")).toBeLessThanOrEqual(width);

    await must(db.from("outreach_people").update({ draft_subject: "Your second clinic", draft_body: "Hi there,\n\nIt has no page.", draft_at: now }).eq("id", person!.id));
    await must(db.from("cmo_runs").update({ status: "done", finished_at: now }).eq("id", draft!.id));
    // It lands on its own, and nothing pretends to work after that.
    await expect(page.getByTestId("setup-progress")).toContainText("Your first email is ready");
    await expect(page.getByTestId("work-scene")).toContainText("Your second clinic");
    await expect(page.getByTestId("feed-email-ready")).toContainText("Harbor Dental");
    await expect(strip).toHaveCount(0);
    await expect(page.getByTestId("feed-email")).toContainText("The next search is tomorrow morning.");
    await page.getByTestId("setup-first-email").click();
    await expect(page).toHaveURL(new RegExp(`/app/agents/email\\?person=${person!.id}`));
  });
}

test("the setup card stays while one job hands over to the next, and goes when nothing follows", async ({ page }) => {
  test.setTimeout(120_000);
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const must = async <T,>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> => {
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data;
  };
  const user: E2EUser = { email: `hand-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  user.id = (await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true })).data.user!.id;
  await must(db.from("profiles").update({ plan: "starter", timezone: "UTC" }).eq("id", user.id));
  await must(db.from("marketing_documents").insert({ user_id: user.id, kind: "product", version: 1, created_by: "agent", body: { name: "Founder Studio" } }));
  await must(db.from("outreach_settings").upsert({ user_id: user.id, per_day: 30, status: "enough" }));
  const now = new Date().toISOString();
  const lease = new Date(Date.now() + 3_600_000).toISOString();
  const steps = ["site", "product", "strategy", "competitors", "post_plan", "brand", "research", "pillars"].map((id) => ({ id, status: "done" }));
  await must(db.from("cmo_runs").insert({ user_id: user.id, kind: "onboard", status: "done", steps, input: { site: "https://founder.test" }, finished_at: now }));
  const zones = await must(db.from("cmo_runs").insert({ user_id: user.id, kind: "outreach_zones", status: "running", started_at: now, lease_until: lease, attempt: 1 }).select("id").single());
  await signIn(page, user);
  await page.goto("/app");
  const card = page.getByTestId("setup-progress");
  const email = page.getByTestId("setup-step").filter({ hasText: "Working out who to email" });
  await expect(email).toHaveAttribute("data-state", "running");
  // The job ends and nothing else runs yet: the card must not blink away.
  await must(db.from("cmo_runs").update({ status: "done", finished_at: now }).eq("id", zones!.id));
  await expect(email).toHaveAttribute("data-state", "done");
  await page.waitForTimeout(4_000);
  await expect(card).toBeVisible();
  // Nothing follows: it does not wait for ever.
  await expect(card).toHaveCount(0, { timeout: 40_000 });
});
