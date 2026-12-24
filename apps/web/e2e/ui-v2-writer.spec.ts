import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/**
 * P3 Writer for every platform (sessions/C.md). C0: the Threads and LinkedIn post cards and the captions on the
 * Studio cards, on fixtures, at 1440 and 390 with axe. C2: the correction card on live rows. C3 on live rows: a
 * Threads and a LinkedIn draft approved (copy + open), a caption edited on a shorts card (a stale hash refused), a
 * voice note deleted. v2 build only: `npm run test:e2e:v2`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

const OUT = join(__dirname, "..", "..", "..", "docs", "shots", "2026-10-28-p3-acceptance", "c");

async function axeAndShot(page: Page, name: string, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Sample cards (`SAMPLE_CARDS`), opened the way the digest links to them; the caption editors are opened too. */
const CARDS: { name: string; id: string; open?: string }[] = [
  { name: "card-threads", id: "card-post-threads" },
  { name: "card-linkedin", id: "card-post-linkedin" },
  { name: "card-shorts-captions", id: "card-shorts", open: "Edit YouTube title and description" },
  { name: "card-finished-captions", id: "card-finished", open: "Edit YouTube title and description" },
  { name: "card-correction", id: "card-correction" },
];

for (const sample of CARDS) {
  test(`${sample.name}: no serious axe violation at 1440 and 390, editor open too`, async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await signIn(page, state().users.a);
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(`/app/inbox/${sample.id}`);
      await expect(page.getByTestId("inbox-card-page").getByTestId("approval-card")).toBeVisible();
      await axeAndShot(page, sample.name, width);
      if (sample.open) {
        await page.getByRole("button", { name: sample.open }).first().click();
        await axeAndShot(page, `${sample.name}-editing`, width);
      }
    }
  });
}

test("LinkedIn shows where “more” cuts the post; approving opens nothing (Schedule asks for the time)", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.goto("/app/inbox/card-post-linkedin");
  const card = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  // The "…more" mark says where the cut is; its tooltip gives the number. The length names its limit in the tooltip.
  await expect(card.getByTestId("post-fold")).toHaveCount(1);
  await expect(card.getByTestId("post-fold")).toHaveAttribute("title", "The first 140 characters show before “more” on a phone.");
  await expect(card.getByTestId("post-count")).toHaveAttribute("title", /of 3000 characters/);
  await expect(card.getByRole("button", { name: "Approve", exact: true })).toBeVisible();

  await page.goto("/app/inbox/card-post-threads");
  const threads = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  await expect(threads.getByTestId("post-count")).toHaveAttribute("title", /of 500 characters/);
  await expect(threads.getByTestId("post-fold")).toHaveCount(0);
  const popups: unknown[] = [];
  page.on("popup", (tab) => popups.push(tab));
  await threads.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved. A schedule card asks you for its time (sample, nothing was sent).")).toBeVisible();
  expect(popups).toHaveLength(0);
});

test("a caption counts its limit and hashtags per platform; too many hashtags cannot be saved", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.goto("/app/inbox/card-shorts");
  const card = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  const youtube = card.getByTestId("caption").filter({ hasText: "YouTube title and description" }).first();
  await expect(youtube).toContainText("#1/3");
  await youtube.getByRole("button", { name: "Edit YouTube title and description" }).click();
  await youtube.getByLabel("Description").fill("Cut by words #a1 #b #c #d");
  await expect(youtube).toContainText("At most 3 hashtags here.");
  await expect(youtube.getByRole("button", { name: "Save caption" })).toBeDisabled();
  await youtube.getByLabel("Description").fill("Cut your demo by deleting words. #editing");
  await youtube.getByRole("button", { name: "Save caption" }).click();
  await expect(youtube).toContainText("Cut your demo by deleting words. #editing");
  await expect(youtube).toContainText("#1/3");
});

// ------------------------------------------------------------------ live rows

const admin = () => {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
};

/** A founder of their own per test, past Setup. */
async function founder(db: SupabaseClient): Promise<E2EUser> {
  const user = { email: `writer-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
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

/** Three X posts the founder approved after rewriting the first line: the third raises a correction card. */
async function repeatedEdits(db: SupabaseClient, userId: string) {
  const edits = [
    ["Tired of editing demos?", "Editing a demo should not take longer than building it."],
    ["What if you could cut by words?", "Cut a video by deleting words."],
    ["Ever wished B-roll found itself?", "B-roll lands on the line you mean."],
  ];
  const day = new Date().toISOString().slice(0, 10);
  for (const [index, [before, after]] of edits.entries()) {
    const id = randomUUID();
    const item = await db.from("content_items").insert({ id, user_id: userId, department: "post", platform: "X", day, idea: `Idea ${index}`, status: "approved", body: { text: before }, final_text: after });
    expect(item.error).toBeNull();
    const decidedAt = new Date(Date.now() - (3 - index) * 3_600_000).toISOString();
    const outcome = await db
      .from("cmo_draft_outcomes")
      .insert({ user_id: userId, item_id: id, department: "post", action: "approve", chosen_version: 0, similarity: 0.3, edit_mode: "HOOK_REWRITTEN", classified_at: decidedAt, decided_at: decidedAt });
    expect(outcome.error).toBeNull();
  }
  const { data } = await db.from("approvals").select("id, content_hash, ref_id").eq("user_id", userId).eq("kind", "correction").eq("status", "waiting").single();
  expect(data).not.toBeNull();
  return data as { id: string; content_hash: string; ref_id: string };
}

test("a correction card shows the repeated edit with two examples; a stale hash is refused; dismiss and keep decide it", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  const card = await repeatedEdits(db, user.id);
  await signIn(page, user);

  const stale = await page.request.post(`/api/v1/approvals/${card.id}`, { data: { action: "approve", contentHash: "0".repeat(64) } });
  expect(stale.ok()).toBeFalsy();
  expect(JSON.stringify(await stale.json())).toMatch(/changed/);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
    await page.goto(`/app/inbox/${card.id}`);
    const view = page.getByTestId("inbox-card-page").getByTestId("approval-card");
    await expect(view).toContainText("You rewrote the first line in 3 posts these two weeks.");
    await expect(view).toContainText("from 3 edits");
    await expect(view.getByRole("list", { name: "Your edits" }).getByRole("listitem")).toHaveCount(2);
    await expect(view).toContainText("B-roll lands on the line you mean.");
    await axeAndShot(page, "live-correction", width);
  }
  const view = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  await view.getByRole("button", { name: "Dismiss" }).click();
  await view.getByRole("button", { name: "Dismiss" }).click();
  await expect.poll(async () => (await db.from("cmo_corrections").select("status").eq("id", card.ref_id).single()).data?.status).toBe("rejected");
  await expect.poll(async () => (await db.from("approvals").select("status").eq("id", card.id).single()).data?.status).toBe("skipped");

  // Another founder keeps the rule: it becomes a rule every draft reads first.
  const other = await founder(db);
  const second = await repeatedEdits(db, other.id);
  await page.context().clearCookies();
  await signIn(page, other);
  await page.goto(`/app/inbox/${second.id}`);
  await page.getByTestId("inbox-card-page").getByRole("button", { name: "Keep as a rule" }).click();
  await expect.poll(async () => (await db.from("cmo_corrections").select("status").eq("id", second.ref_id).single()).data?.status).toBe("active");
});

test("Library → Voice: notes with platform, source and weight; delete asks first; skills say who reads them", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await signIn(page, state().users.a);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
    await page.goto("/app/library?tab=voice&sample=1");
    const notes = page.getByTestId("voice-note");
    await expect(notes).toHaveCount(3);
    await expect(notes.first()).toContainText("All platforms · From your edit: wrong voice");
    await expect(notes.nth(1)).toContainText("LinkedIn");
    await expect(page.getByRole("meter", { name: "Weight of “Short sentences, one idea each.”" })).toBeVisible();
    await page.getByRole("button", { name: "Delete note: “We” on X, “I” on LinkedIn." }).click();
    await expect(page.getByRole("group", { name: "Delete note: “We” on X, “I” on LinkedIn.?" })).toBeVisible();
    await axeAndShot(page, "library-voice-confirm", width);
    await page.getByRole("button", { name: "Keep" }).click();
    await expect(notes).toHaveCount(3);
    await page.getByRole("button", { name: "Delete note: “We” on X, “I” on LinkedIn." }).click();
    await page.getByRole("button", { name: "Delete note", exact: true }).click();
    await expect(notes).toHaveCount(2);

    await page.goto("/app/library?tab=skills&sample=1");
    await expect(page.getByText("Read by Writer, Checker, Sales, Chat")).toBeVisible();
    // Skills are read only: no switch in the pane.
    await expect(page.getByRole("dialog", { name: "Skills" }).getByRole("switch")).toHaveCount(0);
    await axeAndShot(page, "library-skills", width);
  }
});

test("each agent's Drafts tab shows only its own channel, and Composer is one of its tabs", async ({ page }) => {
  await signIn(page, state().users.a);
  // One agent per channel (2026-12-19): the agent page is the filter, so there is no Platform chip row any more.
  for (const channel of ["linkedin", "x"]) {
    await page.goto(`/app/agents/${channel}?sample=1`);
    const rows = page.getByTestId("writer-row");
    await expect(rows.first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Platform" })).toHaveCount(0);
    for (const platform of await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-platform")))) {
      expect(platform?.toLowerCase()).toBe(channel);
    }
  }
  await page.screenshot({ path: "test-results/writer-agent-x-1440.png" });
  // Composer is a tab of the agent, beside Drafts and Calendar, and writes for that channel only.
  await page.getByTestId("agent-tabs").getByRole("link", { name: "Composer" }).click();
  await expect(page).toHaveURL(/\/app\/agents\/x\/composer$/);
  await expect(page.getByTestId("v2-composer")).toBeVisible();
  await expect(page.getByRole("group", { name: "Write for" })).toHaveCount(0);
  await expect(page.getByTestId("agent-tabs").getByRole("link", { name: "Composer" })).toHaveAttribute("aria-current", "page");
});

test("an agent's tab opens at once, while the server is still answering", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.goto("/app/agents/x?sample=1");
  await expect(page.getByTestId("writer-row").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Hold the tab's own content back; what Next loaded ahead of the click still comes through.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/app\/agents\/x\/composer\?.*_rsc=/, async (route) => {
    if (!route.request().headers()["next-router-prefetch"]) await held;
    await route.continue();
  });
  await page.getByTestId("agent-tabs").getByRole("link", { name: "Composer" }).click();
  await expect(page).toHaveURL(/\/app\/agents\/x\/composer$/, { timeout: 5_000 });
  await expect(page.getByTestId("agent-tabs").getByRole("link", { name: "Composer" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("status", { name: "Loading" })).toBeVisible();
  answer();
  await expect(page.getByTestId("v2-composer")).toBeVisible();
});

// ------------------------------------------------------------------ C3: posts and captions on live rows

/** The founder's session as the brain's Studio order runner sees it (`lib/mcp/auth.ts` `brainClientFor`). */
function brainClient(userId: string): SupabaseClient {
  const { url, anon } = state();
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ opencmo_actor: "brain", sub: userId, role: "authenticated", aud: "authenticated", iat: now, exp: now + 600 })}`;
  const token = `${body}.${createHmac("sha256", process.env.SUPABASE_JWT_SECRET!).update(body).digest("base64url")}`;
  return createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
}

/** A post draft waiting on the founder, as Writer leaves it; the calendar's label ("Threads") names the platform. */
async function postCard(db: SupabaseClient, userId: string, platform: string, text: string) {
  const id = randomUUID();
  const item = await db
    .from("content_items")
    .insert({ id, user_id: userId, department: "post", platform, day: new Date().toISOString().slice(0, 10), idea: `${platform} idea`, status: "in_review", body: { text, alternates: [] } });
  expect(item.error).toBeNull();
  const { data } = await db.from("approvals").select("id").eq("ref_kind", "content_item").eq("ref_id", id).eq("status", "waiting").single();
  expect(data).not.toBeNull();
  return { itemId: id, cardId: (data as { id: string }).id };
}

test("an approved Threads draft with no Threads account opens nothing and gets no slot until Threads is connected", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  const threadsText = "I spent more time cutting my demo than building the feature. So the editor came first: delete a word and the cut follows. ".repeat(3).trim();
  expect(threadsText.length).toBeGreaterThan(280);
  const threads = await postCard(db, user.id, "Threads", threadsText);
  // Writer's run files a deliverable under its order; Schedule follows the deliverable once it is decided (A3).
  const week = new Date();
  week.setUTCDate(week.getUTCDate() - ((week.getUTCDay() + 6) % 7));
  const order = await db
    .from("work_orders")
    .insert({ user_id: user.id, week: week.toISOString().slice(0, 10), kind: "post_draft", title: "Threads post", brief: {}, department: "writer", status: "waiting_founder" })
    .select("id")
    .single();
  expect(order.error).toBeNull();
  expect(
    (await db.from("deliverables").insert({ user_id: user.id, order_id: order.data!.id, kind: "post", ref_kind: "content_item", ref_id: threads.itemId, status: "waiting_founder" })).error,
  ).toBeNull();

  await signIn(page, user);
  const popups: unknown[] = [];
  page.on("popup", (tab) => popups.push(tab));
  await page.goto(`/app/inbox/${threads.cardId}`);
  const card = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  await expect(card.getByTestId("post-count")).toHaveAttribute("title", `${threadsText.length} of 500 characters`);
  // With its accounts read (a founder with a plan), a post with no account to post to reads plain "Approve": it is
  // scheduled only once Threads is connected (20270206040000, 20270206090000).
  await card.getByRole("button", { name: /^Approve$/ }).click();
  await expect(page.getByText(/Approved\. Nothing goes out on Threads until you connect it on the Post page/)).toBeVisible();
  expect(popups).toHaveLength(0);
  await expect.poll(async () => (await db.from("content_items").select("status, final_text").eq("id", threads.itemId).single()).data).toEqual({ status: "approved", final_text: threadsText });
  await expect.poll(async () => (await db.from("cmo_draft_outcomes").select("platform").eq("item_id", threads.itemId).single()).data?.platform).toBe("threads");
  // No Threads account: no slot at all, and no schedule card asks (connecting Threads schedules it).
  await expect
    .poll(async () => (await db.from("schedule_slots").select("platform, mode, status").eq("user_id", user.id)).data)
    .toEqual([]);
  expect((await db.from("approvals").select("kind").eq("user_id", user.id).eq("status", "waiting").eq("kind", "schedule")).data).toEqual([]);
});

test("a caption is edited on a live shorts card: same card, new hash, a stale hash refused, delivered under its short", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  const jobId = randomUUID();
  const parentClip = randomUUID();
  const document = { version: 1, stage: { name: "Cut by words" } };
  expect((await db.from("jobs").insert({ id: jobId, user_id: user.id, kind: "edit", source_url: "editor://blank", duration_seconds: 60, status: "done" })).error).toBeNull();
  expect((await db.from("clips").insert({ id: parentClip, job_id: jobId, idx: -1, hook: "Cut by words", start_seconds: 0, end_seconds: 0, kind: "blank" })).error).toBeNull();
  expect((await db.from("editor_projects").insert({ clip_id: parentClip, document })).error).toBeNull();
  const { data: hash } = await db.rpc("editor_document_hash", { p_document: document });
  const me = createClient(state().url, state().anon, { auth: { persistSession: false } });
  expect((await me.auth.signInWithPassword({ email: user.email, password: user.password })).error).toBeNull();
  expect((await me.rpc("mark_finished", { p_clip_id: parentClip, p_document_hash: hash })).error).toBeNull();
  const { data: order } = await db.from("work_orders").select("id").eq("user_id", user.id).eq("kind", "cut_shorts").single();
  // Writer's and Studio's runners are not under test: paused once the order exists, they leave this founder's rows alone.
  expect((await db.from("profiles").update({ cmo_paused_at: new Date().toISOString() }).eq("id", user.id)).error).toBeNull();
  const { data: batch, error } = await brainClient(user.id).rpc("short_batch_create", {
    p_parent_clip_id: parentClip,
    p_parent_hash: hash,
    p_order_id: order!.id,
    p_shorts: [{ source_start: 0, source_end: 22, hook: "Cut by words", title: "Cut by words", reason: "Opens on the pain", document: { version: 1, stage: { name: "s0" } } }],
  });
  expect(error).toBeNull();
  const batchId = (batch as { batch_id: string }).batch_id;
  const { data: shorts } = await db.from("shorts").select("short_clip_id").eq("batch_id", batchId);
  const shortClip = shorts![0]!.short_clip_id as string;
  const taskId = randomUUID();
  await db.from("tasks").insert({ id: taskId, user_id: user.id, kind: "render_document", clip_id: shortClip, job_id: jobId, status: "running", request_id: randomUUID(), payload: {} });
  await db.from("tasks").update({ status: "done", output_path: `${user.id}/${taskId}.mp4` }).eq("id", taskId);
  const saved = await db.rpc("cmo_save_caption", { p_user: user.id, p_run: null, p_clip: shortClip, p_profile: "youtube", p_text: "Cut your demo by deleting words. #editing #buildinpublic", p_title: "Cut by words" });
  expect(saved.error).toBeNull();
  const captionId = (saved.data as { id: string }).id;
  const { data: before } = await db.from("approvals").select("id, content_hash").eq("ref_kind", "short_batch").eq("ref_id", batchId).eq("status", "waiting").single();
  expect(before).not.toBeNull();

  await signIn(page, user);
  await page.goto(`/app/inbox/${before!.id}`);
  const card = page.getByTestId("inbox-card-page").getByTestId("approval-card");
  const youtube = card.getByTestId("caption").filter({ hasText: "YouTube title and description" });
  await expect(youtube).toContainText("#2/3");
  await youtube.getByRole("button", { name: "Edit YouTube title and description" }).click();
  await youtube.getByLabel("Description").fill("Your transcript is the timeline. #editing");
  await youtube.getByRole("button", { name: "Save caption" }).click();
  await expect(youtube).toContainText("Your transcript is the timeline. #editing");
  await expect.poll(async () => (await db.from("content_items").select("body").eq("id", captionId).single()).data?.body?.text).toBe("Your transcript is the timeline. #editing");
  const { data: after } = await db.from("approvals").select("id, content_hash, status").eq("id", before!.id).single();
  expect(after!.status).toBe("waiting");
  expect(after!.content_hash).not.toBe(before!.content_hash);

  // A tab still showing the old card is refused, for a caption and for the decision.
  const stale = await page.request.post(`/api/v1/approvals/${before!.id}`, { data: { action: "edit_caption", contentHash: before!.content_hash, caption: captionId, text: "Old tab" } });
  expect(stale.ok()).toBeFalsy();
  expect(JSON.stringify(await stale.json())).toMatch(/changed/);

  // The card on screen took the new hash: approving it goes through and delivers the caption under its short.
  await card.getByRole("button", { name: "Approve batch" }).click();
  await expect.poll(async () => (await db.from("approvals").select("status").eq("id", before!.id).single()).data?.status).toBe("approved");
  const { data: shortDeliverable } = await db.from("deliverables").select("id").eq("ref_kind", "clip").eq("ref_id", shortClip).single();
  await expect.poll(async () => (await db.from("deliverables").select("parent_id").eq("ref_kind", "content_item").eq("ref_id", captionId).maybeSingle()).data?.parent_id).toBe(shortDeliverable!.id);
});

test("a voice note learned from a decision shows live in Writer and Library, and the founder deletes it", async ({ page }) => {
  const db = admin();
  const user = await founder(db);
  // The founder approved an X post as written: A1 writes the voice note from the decision itself.
  const itemId = randomUUID();
  const text = "Cut a video by deleting words. The transcript is the timeline.";
  expect(
    (await db.from("content_items").insert({ id: itemId, user_id: user.id, department: "post", platform: "X", day: new Date().toISOString().slice(0, 10), idea: "Cut by words", status: "approved", body: { text }, final_text: text })).error,
  ).toBeNull();
  expect(
    (
      await db
        .from("cmo_draft_outcomes")
        .insert({ user_id: user.id, item_id: itemId, department: "post", action: "approve", chosen_version: 0, similarity: 1, edit_mode: "NO_MEANINGFUL_EDIT", classified_at: new Date().toISOString() })
    ).error,
  ).toBeNull();
  const { data: notes } = await db.from("cmo_memories").select("id, body").eq("user_id", user.id).eq("topic", "post").eq("kind", "preference");
  expect(notes).toHaveLength(1);
  const note = notes![0] as { id: string; body: string };

  await signIn(page, user);
  await page.goto("/app/agents/x");
  await expect(page.getByRole("region", { name: "Your voice" })).toContainText(note.body);

  await page.goto("/app/library?tab=voice");
  const row = page.getByTestId("voice-note");
  await expect(row).toHaveCount(1);
  const voice = page.getByRole("region", { name: /^Learned notes/ });
  await expect(voice).toContainText(note.body);
  await expect(voice.getByText(/sample/i)).toHaveCount(0);
  await expect(row).toContainText("X · Approved as written");
  await row.getByRole("button", { name: /^Delete note:/ }).click();
  const deleted = page.waitForResponse((r) => r.url().includes("/api/v1/library/voice/") && r.request().method() === "DELETE");
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  const response = await deleted;
  expect(response.status(), await response.text()).toBe(200);
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await db.from("cmo_memories").select("id").eq("id", note.id)).data?.length).toBe(0);
  await page.reload();
  await expect(page.getByText("No notes yet.")).toBeVisible();
});
