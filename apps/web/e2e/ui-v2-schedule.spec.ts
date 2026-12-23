import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { signIn, state } from "./helpers";

/**
 * P4 Schedule and Publish (sessions/C.md C4), on live rows with the fake Zernio (`OPENCMO_PUBLISH_FAKE=1`, set by
 * `e2e/run.ts`): connect and disconnect an account, approve a schedule card, drag its slot (the card asks again),
 * retry a failed post, and post one yourself from its copy-and-open card. v2 build only: `npm run test:e2e:schedule`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:schedule");

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

async function founder(db: SupabaseClient): Promise<E2EUser> {
  const user = { email: `schedule-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  expect(created.error).toBeNull();
  user.id = created.data.user!.id;
  // Approving and posting need a plan (cmo-review-3 A3); these founders decide and post.
  expect((await db.from("profiles").update({ plan: "starter" }).eq("id", user.id)).error).toBeNull();
  const doc = await db
    .from("marketing_documents")
    .insert({ user_id: user.id, kind: "product", version: 1, created_by: "user", body: { name: "Ferreto", one_liner: "A customer-finding tool for founders." } });
  expect(doc.error).toBeNull();
  return user;
}

/** The founder's X account, as B2's callback stores it after the fake Zernio's OAuth. */
async function connectX(db: SupabaseClient, userId: string) {
  expect((await db.rpc("zernio_profile_save", { p_user: userId, p_profile: `prof-${userId}` })).error).toBeNull();
  const saved = await db.rpc("social_account_save", { p_user: userId, p_platform: "x", p_handle: "@founder", p_avatar_url: null, p_zernio_account_id: `acc-${userId}` });
  expect(saved.error).toBeNull();
}

/**
 * A post Writer left for the founder, under its order (as the runner files it). Since cmo-review-3 1.2 its card shows a
 * time; these tests drop it first (an older card without one), so approving it makes Schedule propose the time on a
 * schedule card (A3). Returns the item and its waiting card.
 */
async function waitingPost(db: SupabaseClient, user: E2EUser, platform: "X" | "LinkedIn" | "Threads", text: string, timed: boolean) {
  const week = new Date();
  week.setUTCDate(week.getUTCDate() - ((week.getUTCDay() + 6) % 7));
  const order = await db
    .from("work_orders")
    .insert({ user_id: user.id, week: week.toISOString().slice(0, 10), kind: "post_draft", title: `${platform} post`, brief: {}, department: "writer", status: "waiting_founder" })
    .select("id")
    .single();
  expect(order.error).toBeNull();
  const itemId = randomUUID();
  const item = await db
    .from("content_items")
    .insert({ id: itemId, user_id: user.id, department: "post", platform, day: new Date().toISOString().slice(0, 10), idea: text, status: "in_review", body: { text, alternates: [] } });
  expect(item.error).toBeNull();
  expect((await db.from("deliverables").insert({ user_id: user.id, order_id: order.data!.id, kind: "post", ref_kind: "content_item", ref_id: itemId, status: "waiting_founder" })).error).toBeNull();
  if (!timed) expect((await db.from("content_items").update({ body: { text, alternates: [], proposed: null } }).eq("id", itemId)).error).toBeNull();
  const { data: card } = await db.from("approvals").select("id, content_hash, snapshot").eq("ref_kind", "content_item").eq("ref_id", itemId).eq("status", "waiting").single();
  return { itemId, card: card as { id: string; content_hash: string; snapshot: { proposed?: { at: string; mode: string } } } };
}

/** A post approved from a card without a time: Schedule asks for its time on a schedule card. */
async function approvedPost(db: SupabaseClient, user: E2EUser, platform: "X" | "LinkedIn", text: string) {
  const { itemId, card } = await waitingPost(db, user, platform, text, false);

  const me = createClient(state().url, state().anon, { auth: { persistSession: false } });
  expect((await me.auth.signInWithPassword({ email: user.email, password: user.password })).error).toBeNull();
  const decided = await me.rpc("approval_decide", { p_id: card!.id, p_action: "approve", p_payload: { content_hash: card!.content_hash, via: "app" } });
  expect(decided.error).toBeNull();

  const deliverable = (await db.from("deliverables").select("id").eq("ref_kind", "content_item").eq("ref_id", itemId).single()).data!.id;
  const readSlot = async () =>
    (await db.from("schedule_slots").select("id, platform, mode, status, publish_at, approval_id").eq("deliverable_id", deliverable).maybeSingle()).data as SlotRow | null;
  await expect.poll(readSlot).not.toBeNull();
  const slot = (await readSlot())!;
  return { itemId, slot };
}

type SlotRow = { id: string; platform: string; mode: string; status: string; publish_at: string; approval_id: string | null };

async function openCard(page: Page, id: string) {
  await page.goto(`/app/inbox/${id}`);
  return page.getByTestId("inbox-card-page").getByTestId("approval-card");
}

const mondayOf = (iso: string) => {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

test("a post card shows its time; approving it schedules the post then, with no schedule card", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await connectX(db, user.id);
  const { itemId, card } = await waitingPost(db, user, "X", "Cut a demo by deleting words, not by scrubbing a timeline.", true);
  expect(card.snapshot.proposed?.mode).toBe("publish");
  const at = card.snapshot.proposed!.at;

  await signIn(page, user);
  const view = await openCard(page, card.id);
  await expect(view.getByTestId("post-when")).toContainText("Goes out");
  // The line shows the logo, the account and the time; the full sentence is its tooltip.
  await expect(view.getByTestId("post-when")).toContainText("@founder");
  await expect(view.getByTestId("post-when")).toHaveAttribute("title", /on X \(@founder\)/);
  await view.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/Approved for .*, your time, on X\./)).toBeVisible();

  const deliverable = (await db.from("deliverables").select("id").eq("ref_kind", "content_item").eq("ref_id", itemId).single()).data!.id;
  const readSlot = async () => (await db.from("schedule_slots").select("id, status, publish_at, approval_id").eq("deliverable_id", deliverable).maybeSingle()).data as SlotRow | null;
  await expect.poll(async () => (await readSlot())?.status).toBe("waiting");
  const slot = (await readSlot())!;
  expect(new Date(slot.publish_at).toISOString()).toBe(new Date(at).toISOString());
  // The approval the firing reads is the post card's decision: no schedule card waits.
  expect((await db.from("approvals").select("status").eq("id", slot.approval_id!).single()).data?.status).toBe("approved");
  expect((await db.from("approvals").select("id").eq("ref_kind", "schedule_slot").eq("ref_id", slot.id).eq("status", "waiting")).data).toEqual([]);

  await page.goto(`/app/agents/x/calendar?from=${mondayOf(slot.publish_at)}`);
  await expect(page.locator(`[data-slot-id="${slot.id}"]`)).toBeVisible();
  await page.screenshot({ path: "test-results/calendar-1440.png" });
  // The selected post's drawer: the logo, the account and the time in its head.
  await page.locator(`[data-slot-id="${slot.id}"]`).click();
  await expect(page.getByTestId("calendar-drawer")).toBeVisible();
  await page.screenshot({ path: "test-results/calendar-drawer-1440.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/calendar-390.png", fullPage: true });
});

test("Settings → Accounts: connect Threads through the fake Zernio, then disconnect it", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await signIn(page, user);
  await page.goto("/app/settings");
  // The panel is the section the heading names (`Panel`: the id is on its h2).
  const panel = page.locator('section[aria-labelledby="settings-connected-accounts"]');
  await panel.getByRole("button", { name: "Connect Threads" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Threads is connected." })).toBeVisible();
  expect(new URL(page.url()).searchParams.has("connected")).toBe(false);
  await expect.poll(async () => (await db.from("social_accounts").select("platform, status").eq("user_id", user.id)).data).toEqual([{ platform: "threads", status: "connected" }]);

  const row = panel.getByTestId("settings-account").filter({ hasText: "Threads" });
  await row.getByRole("button", { name: "Disconnect" }).click();
  await row.getByRole("button", { name: "Disconnect Threads" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Threads is disconnected." })).toBeVisible();
  await expect(row.getByRole("button", { name: "Connect Threads" })).toBeVisible();
  await expect.poll(async () => (await db.from("social_accounts").select("id").eq("user_id", user.id)).data).toEqual([]);
});

test("a schedule card is approved; dragging its slot to another day asks again with a new card", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await connectX(db, user.id);
  const { slot } = await approvedPost(db, user, "X", "Cut a demo by deleting words. No timeline.");
  expect(slot).toMatchObject({ platform: "x", mode: "publish", status: "proposed" });

  await signIn(page, user);
  const card = await openCard(page, slot.approval_id!);
  await expect(card).toContainText("Approve and it posts");
  await card.getByRole("button", { name: "Approve time" }).click();
  await expect.poll(async () => (await db.from("schedule_slots").select("status").eq("id", slot.id).single()).data?.status).toBe("waiting");

  await page.goto(`/app/agents/x/calendar?from=${mondayOf(slot.publish_at)}`);
  // Month view, so the day after the slot is on screen even when the slot is on the week's Sunday: moving it back
  // instead could land on a time already past (a Sunday slot seen on a Saturday), which the server rightly refuses.
  await page.getByTestId("post-view-switch").getByRole("link", { name: "Month" }).click();
  // Calendar.dc.html: one column per day, a card per slot.
  const days = page.getByTestId("v2-schedule").getByTestId("calendar-grid").getByTestId("calendar-day");
  await expect(days).toHaveCount(28);
  // The card's own day, in the founder's zone as the Calendar keys it (`data-day`); the target is the next day.
  const slotCard = page.locator(`[data-slot-id="${slot.id}"]`);
  const fromKey = await slotCard.evaluate((el) => (el.closest("[data-day]") as HTMLElement).dataset.day!);
  const keys = await days.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.day!));
  const at = keys.indexOf(fromKey);
  const toDay = page.getByTestId("v2-schedule").locator(`[data-day="${keys[at + 1]}"]`);
  // The card's own drag events, carrying one DataTransfer from the card to the day: the page's handlers run as they do
  // under a founder's mouse, without depending on how Chromium starts a native drag from synthetic mouse steps.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await slotCard.dispatchEvent("dragstart", { dataTransfer });
  await toDay.dispatchEvent("dragover", { dataTransfer });
  await toDay.dispatchEvent("drop", { dataTransfer });
  await expect(page.getByText("New time saved. A new card asks you to approve it.")).toBeVisible();

  await expect.poll(async () => (await db.from("schedule_slots").select("status, approval_id").eq("id", slot.id).single()).data?.approval_id).not.toBe(slot.approval_id);
  const moved = (await db.from("schedule_slots").select("status, publish_at, approval_id").eq("id", slot.id).single()).data!;
  expect(moved.status).toBe("proposed");
  expect(Math.abs(Date.parse(moved.publish_at) - Date.parse(slot.publish_at))).toBe(86_400_000);
  // The new card waits; the founder's earlier approval no longer stands for this slot.
  expect((await db.from("approvals").select("status").eq("id", moved.approval_id!).single()).data?.status).toBe("waiting");
});

test("a failed post shows why and Retry posts it again", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await connectX(db, user.id);
  const { slot } = await approvedPost(db, user, "X", "Most AI video tools stop at the first draft.");
  await signIn(page, user);
  await (await openCard(page, slot.approval_id!)).getByRole("button", { name: "Approve time" }).click();
  await expect.poll(async () => (await db.from("schedule_slots").select("status").eq("id", slot.id).single()).data?.status).toBe("waiting");

  // What B3's handler or the webhook records when X refuses it (service role).
  const failed = await db.rpc("publish_status", {
    p_slot: slot.id,
    p_status: "failed",
    p_error: { code: "refused", message: "X refused the post: duplicate content.", retryable: true },
  });
  expect(failed.error).toBeNull();
  const cardId = (await db.from("schedule_slots").select("approval_id").eq("id", slot.id).single()).data!.approval_id!;
  const card = await openCard(page, cardId);
  await expect(card).toContainText("X refused the post: duplicate content.");
  await card.getByRole("button", { name: "Retry" }).click();
  await expect.poll(async () => (await db.from("schedule_slots").select("status").eq("id", slot.id).single()).data?.status).toBe("waiting");
});

// 20270206040000: a post is scheduled only for a platform with a connected account. Until then an unconnected
// platform got an `intent` slot to copy and post by hand; that slot could only settle `failed` with `no_account`, and
// the failure asked for a new time, so one platform chosen at onboarding and never connected filled the calendar with
// copies of a post that was never going to go out.
test("no LinkedIn account: an approved post is scheduled nowhere, and the LinkedIn agent says it is off", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  const text = "Why we built the editor before anything else.";
  const { itemId, card } = await waitingPost(db, user, "LinkedIn", text, false);

  const me = createClient(state().url, state().anon, { auth: { persistSession: false } });
  expect((await me.auth.signInWithPassword({ email: user.email, password: user.password })).error).toBeNull();
  const decided = await me.rpc("approval_decide", { p_id: card!.id, p_action: "approve", p_payload: { content_hash: card!.content_hash, via: "app" } });
  expect(decided.error).toBeNull();
  await expect.poll(async () => (await db.from("content_items").select("status").eq("id", itemId).single()).data?.status).toBe("approved");

  // The words are approved and kept; there is simply nowhere to send them.
  const deliverable = (await db.from("deliverables").select("id").eq("ref_kind", "content_item").eq("ref_id", itemId).single()).data!.id;
  expect((await db.from("schedule_slots").select("id").eq("deliverable_id", deliverable)).data).toEqual([]);

  // And the LinkedIn agent's own page says why it does nothing.
  await signIn(page, user);
  await page.goto("/app/agents/linkedin");
  await expect(page.getByTestId("agent-linkedin")).toContainText("Off: no account is connected yet.");
});

// Posts a day and the calendar agree (owner, 2026-12-23): changing the count changes the planned days at once.
test("the calendar follows the posts a day, and a post for X and Threads is on both", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await connectX(db, user.id);
  const threads = await db.rpc("social_account_save", { p_user: user.id, p_platform: "threads", p_handle: "@founder", p_avatar_url: null, p_zernio_account_id: `acc-th-${user.id}` });
  expect(threads.error).toBeNull();
  expect((await db.from("profiles").update({ timezone: "UTC", posting_plan: { text: { x: 1, threads: 1, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } }).eq("id", user.id)).error).toBeNull();
  const pillars = [{ name: "Finding buyers", promise: "Where buyers ask", evidence: [] }];
  expect((await db.from("marketing_documents").insert({ user_id: user.id, kind: "post_plan", version: 1, created_by: "user", body: { pillars } })).error).toBeNull();
  const lines = ["Read old forum threads before writing an offer", "Answer pricing questions with one number"];
  expect((await db.from("ingredients").insert(lines.map((line) => ({ user_id: user.id, pillar: "Finding buyers", line, kind: "tip", origin: "founder" })))).error).toBeNull();

  // Next week, so the days are ahead whatever day this runs on; the first of them already has its post.
  const monday = new Date(`${mondayOf(new Date().toISOString())}T00:00:00Z`).getTime() + 7 * 86_400_000;
  const day = (n: number) => new Date(monday + n * 86_400_000).toISOString().slice(0, 10);
  const plan = (n: number) => ({ slot: 0, targets: ["x", "threads"], plan: { pillar: "Finding buyers", line: `Planned idea ${n}`, format: "steps", kind: "tip" } });
  expect((await db.from("content_items").insert([0, 1].map((n) => ({ user_id: user.id, department: "post", platform: "X", day: day(n), idea: `Planned idea ${n}`, status: "planned", body: plan(n) })))).error).toBeNull();

  await signIn(page, user);
  await page.goto(`/app/agents/threads/calendar?from=${day(0)}`);
  const posts = (n: number) => page.locator(`[data-day="${day(n)}"]`).getByTestId("calendar-planned");
  await expect(posts(0)).toHaveCount(1);
  await expect(posts(0)).toContainText("Planned idea 0");

  await page.goto(`/app/agents/x/calendar?from=${day(0)}`);
  await expect(posts(0)).toHaveCount(1);
  await page.getByTestId("agent-panel").getByRole("button", { name: "More posts" }).click();
  await expect(posts(0)).toHaveCount(2);
  await expect(posts(1)).toHaveCount(2);
  // Two ideas in the Library, more posts than that: it says so, and the calendar shows which.
  await expect(page.getByTestId("calendar-missing")).toContainText("no idea yet");
  await expect(posts(0).filter({ hasText: "No idea yet" })).toHaveCount(1);
  await page.screenshot({ path: "test-results/calendar-planned-1440.png" });
  await page.locator('[data-testid="calendar-planned"]').first().click();
  await expect(page.getByTestId("planned-note")).toBeVisible();
  await page.screenshot({ path: "test-results/calendar-planned-drawer-1440.png" });
  await page.getByTestId("calendar-drawer").getByRole("button", { name: "Close" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/calendar-planned-390.png", fullPage: true });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.screenshot({ path: "test-results/calendar-planned-1920.png" });
  await page.getByTestId("post-view-switch").getByRole("link", { name: "Month" }).click();
  await expect(page.getByTestId("calendar-day")).toHaveCount(28);
  await page.screenshot({ path: "test-results/calendar-month-1920.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: "test-results/calendar-month-1440.png" });
  await page.getByTestId("post-view-switch").getByRole("link", { name: "Week" }).click();
  await expect(page.getByTestId("calendar-day")).toHaveCount(7);

  await page.getByTestId("agent-panel").getByRole("button", { name: "Fewer posts" }).click();
  await expect(posts(0)).toHaveCount(1);
  await expect(posts(0)).toContainText("Planned idea 0");
  await expect.poll(async () => (await db.from("content_items").select("id").eq("user_id", user.id).gte("day", day(0)).eq("status", "planned")).data?.length).toBe(2);
});

// The founder's own hand on the plan (owner, 2026-12-23): another day, another idea, fewer days a week.
test("a planned post is moved and rewritten on the calendar, and the week keeps to the posting days", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  await connectX(db, user.id);
  expect((await db.from("profiles").update({ timezone: "UTC", posting_plan: { text: { x: 1, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } }).eq("id", user.id)).error).toBeNull();
  // From today on, so every day is one a post can move to, on whatever weekday this runs.
  const start = Date.now();
  const day = (n: number) => new Date(start + n * 86_400_000).toISOString().slice(0, 10);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  expect((await db.from("content_items").insert([1, 2, 3].map((n) => ({ user_id: user.id, department: "post", platform: "X", day: day(n), idea: `Planned idea ${n}`, status: "planned", body: { slot: 0, targets: ["x"], plan: { pillar: "Buyers", line: `Planned idea ${n}`, format: "steps" } } })))).error).toBeNull();

  await signIn(page, user);
  await page.goto(`/app/agents/x/calendar?from=${day(0)}&range=month`);
  const on = (n: number) => page.locator(`[data-day="${day(n)}"]`).getByTestId("calendar-planned");
  await expect(on(1)).toContainText("08:00");

  // Dragged onto a day that has its post: the two change places.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await on(1).dispatchEvent("dragstart", { dataTransfer });
  await page.locator(`[data-day="${day(2)}"]`).dispatchEvent("dragover", { dataTransfer });
  await page.locator(`[data-day="${day(2)}"]`).dispatchEvent("drop", { dataTransfer });
  await expect(page.getByText("The two posts changed days.")).toBeVisible();
  await expect(on(2)).toHaveAttribute("title", /^Planned idea 1\./);
  await expect(on(1)).toHaveAttribute("title", /^Planned idea 2\./);

  // Its idea, in the founder's words.
  await on(3).click();
  const drawer = page.getByTestId("calendar-drawer");
  await drawer.getByRole("button", { name: "Edit idea" }).click();
  await drawer.getByLabel("What the post says").fill("Why I answer every quote within an hour");
  await drawer.getByRole("button", { name: "Save idea" }).click();
  await expect(drawer.getByRole("heading", { name: "Why I answer every quote within an hour" })).toBeVisible();
  const mine = await db.from("content_items").select("body").eq("user_id", user.id).eq("idea", "Why I answer every quote within an hour").single();
  expect(mine.data?.body).toMatchObject({ source: "founder" });
  expect(mine.data?.body).not.toHaveProperty("plan");

  // And by the picker, for a founder without a mouse.
  await drawer.getByRole("button", { name: "Move" }).click();
  await page.screenshot({ path: "test-results/calendar-move-1440.png" });
  await drawer.getByRole("button", { name: new RegExp(`\\b${Number(day(1).slice(8))}$`) }).click();
  await expect(on(1)).toHaveAttribute("title", /^Why I answer/);

  // One weekday off: its post leaves, the others stay.
  await page.keyboard.press("Escape");
  const off = names[new Date(`${day(3)}T12:00:00Z`).getUTCDay()]!;
  const button = page.getByTestId("agent-panel").getByTestId("posting-days").getByRole("button", { name: off });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await db.from("content_items").select("day").eq("user_id", user.id).eq("status", "planned").eq("day", day(3))).data?.length).toBe(0);
  await expect(page.locator(`[data-day="${day(3)}"]`)).toContainText("No posts");
  await page.getByTestId("agent-panel").screenshot({ path: "test-results/posting-days.png" });
  expect((await db.from("content_items").select("idea").eq("user_id", user.id).eq("status", "planned").eq("day", day(1))).data).toEqual([{ idea: "Why I answer every quote within an hour" }]);
});
