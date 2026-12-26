import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { signIn, state } from "./helpers";

/**
 * Tầng CMO đợt 1–2, chạy thật trên Supabase local với model + Reddit giả (OPENCMO_AGENT_FAKE=1):
 * lập lịch tuần (W1) → soạn bài X (W2) → duyệt → đăng hỗ trợ (W3) → quét Reddit (W4) → chat CMO.
 *
 * User riêng (tạo ở đây) để document đã gieo không đổi màn `/app` của test khác.
 */
test("AI CMO: lập lịch, soạn bài X, duyệt, đánh dấu đã đăng, quét Reddit, chat", async ({ page }) => {
  test.setTimeout(240_000);
  const { url, service } = state();
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const email = `e2e-cmo-${Date.now()}@test.local`;
  const password = "e2e-cmo-password";
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`Không tạo được user: ${error?.message}`);
  const userId = created.user.id;
  await admin.from("credit_ledger").insert({ user_id: userId, delta: 50_000, reason: "E2E top-up" });
  const docs = {
    product: { name: "Paylane", category: "SaaS", one_liner: "Invoicing that chases late payments for freelancers.", description: "Reminders on day 3, 7 and 14.", audience: "Freelancers", problems: ["Late payments"], features: ["Reminders"], pricing: "$12/month" },
    strategy: { icp: "Freelancers who invoice 3 to 15 clients a month and hate chasing payments.", pains: ["Late payments", "Awkward follow-ups"], positioning: "Invoicing that follows up for you.", value_props: ["Get paid faster"] },
    brand: { voice: "Plain and friendly, a little dry.", avoid: ["revolutionary"] },
    competitors: { competitors: [{ name: "FreshBooks", website: "https://www.freshbooks.com", difference: "Simpler" }] },
    post_plan: { topics: ["The 3-7-14 reminder rule", "Why invoices go unpaid"], channels: ["x"], rhythm: "Daily",
      pillars: [{ name: "Late payments", promise: "Get paid without chasing", standing: "", proof: "reasoned", evidence: [], formats: [] }] },
  };
  for (const [kind, body] of Object.entries(docs)) {
    const { error: insertError } = await admin.from("marketing_documents").insert({ user_id: userId, kind, version: 1, body, created_by: "agent" });
    if (insertError) throw new Error(insertError.message);
  }
  // The week's posts are written from the pillars' ingredients (since 2026-12-20), and an empty shelf plans none.
  const lines = ["The third reminder gets most late invoices paid", "A due date in the subject line is read first", "Freelancers wait to chase because it feels rude",
    "A deposit filters out clients who pay late", "Friday reminders are opened on Monday", "One link to pay beats a bank transfer", "Clients forget invoices, they rarely refuse them"];
  const { error: shelfError } = await admin.from("ingredients").insert(lines.map((line) => ({ user_id: userId, pillar: "Late payments", line, kind: "tip", origin: "founder" })));
  if (shelfError) throw new Error(shelfError.message);

  // Only a connected account gets posts of its own (since 2026-12-19).
  for (const step of [
    await admin.rpc("zernio_profile_save", { p_user: userId, p_profile: `prof-${userId}` }),
    await admin.rpc("social_account_save", { p_user: userId, p_platform: "x", p_handle: "@founder", p_avatar_url: null, p_zernio_account_id: `acc-${userId}` }),
    await admin.from("profiles").update({ posting_plan: { text: { x: 1, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } }).eq("id", userId),
  ]) {
    if (step.error) throw new Error(step.error.message);
  }

  await signIn(page, { email, password, id: userId });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/app");
  await expect(page.getByTestId("cmo-workspace")).toBeVisible();

  // W1: Plan my week → lịch có mục, mỗi mục sửa/xoá được.
  await page.getByTestId("cmo-plan-week").click();
  const calendar = page.locator(".cmo-calendar li");
  await expect(calendar.first()).toBeVisible({ timeout: 60_000 });
  expect(await calendar.count()).toBeGreaterThanOrEqual(5);

  // W2: X Agent → Run now → thẻ bài X chờ duyệt.
  // Hàng agent mở ra giữ nguyên trạng thái mở → nút Run now phải tìm trong đúng hàng.
  const agentRow = (name: RegExp) => page.locator(".cmo-agent-row", { has: page.getByRole("button", { name }) });
  await page.getByRole("button", { name: /^X Agent/ }).click();
  await agentRow(/^X Agent/).getByRole("button", { name: "Run now" }).click();
  const card = page.getByTestId("cmo-feed-post").first();
  await expect(card).toBeVisible({ timeout: 60_000 });

  // W3 đăng hỗ trợ: Approve → "Post on X" mở trang soạn sẵn của X → đánh dấu đã đăng.
  await card.getByRole("button", { name: "Approve" }).click();
  const postLink = card.getByRole("link", { name: /Post on X/ });
  await expect(postLink).toBeVisible();
  expect(await postLink.getAttribute("href")).toMatch(/^https:\/\/x\.com\/intent\/post\?text=/);
  await card.getByRole("button", { name: "I posted it" }).click();
  await expect(page.getByTestId("cmo-feed-post")).toHaveCount(0);

  // W4 (the Reddit Agent's Run now, its thread cards with a score and a drafted reply) went with the Sales scan on
  // 2026-12-18. The Reddit agent writes posts now, and `lib/cmo/jobs/reddit-draft.check.ts` covers it.

  // Video packs are gone with the clipping tool: no Video Agent in the departments.
  await expect(page.getByRole("button", { name: /^Video Agent/ })).toHaveCount(0);

  // Activity: console mở ngay dưới thanh trên (không phải hộp thoại), ghi từng bước của W1 và W2.
  await page.getByTestId("cmo-log-open").click();
  const consoleLog = page.getByTestId("cmo-log");
  await expect(consoleLog.getByText("next_due_item")).toBeVisible();
  await page.getByTestId("cmo-log-open").click();
  await expect(page.getByTestId("cmo-log-open")).toHaveAttribute("aria-expanded", "false");

  // Marketing plan nằm TRONG dashboard: tài liệu mở thành sheet, URL mang ?doc=, không tải lại trang.
  await page.evaluate(() => ((window as unknown as { __stay: boolean }).__stay = true));
  await page.getByTestId("cmo-docrow-strategy").click();
  const sheet = page.getByTestId("cmo-doc-sheet");
  await expect(sheet.getByRole("heading", { name: "Marketing Strategy" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\?doc=strategy$/);
  // Sheet nằm trên màn 4 cột: rail vẫn thu thành cột icon, không bung ra ép cột.
  await expect(page.locator(".rail")).not.toHaveClass(/is-open/);
  await sheet.getByRole("button", { name: "Edit" }).click();
  await sheet.getByLabel("Positioning").fill("Short, warm, no jargon.");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByText("Short, warm, no jargon.")).toBeVisible();
  await expect(sheet.getByText(/Edited by you · version 2/)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(sheet.getByRole("heading", { name: "Competitor Analysis" })).toBeVisible();
  await expect(page).toHaveURL(/\?doc=competitors$/);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/app$/);
  expect(await page.evaluate(() => (window as unknown as { __stay?: boolean }).__stay)).toBe(true);
  // Link cũ /app/cmo vẫn tới đúng chỗ.
  await page.goto("/app/cmo");
  await expect(page).toHaveURL(/\/app\?doc=product$/);
  await expect(page.getByTestId("cmo-doc-sheet").getByRole("heading", { name: "Product Information" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Chat CMO (agent duy nhất): nhớ một điều người dùng dặn.
  await page.getByRole("textbox", { name: "Ask Ferreto" }).fill("Remember: never mention pricing in posts.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("[data-role=cmo]").last()).toContainText("Noted", { timeout: 30_000 });
  const { data: memories } = await admin.from("cmo_memories").select("body").eq("user_id", userId);
  expect((memories ?? []).map((m) => m.body)).toContain("never mention pricing in posts.");

  // H2/H3: the chat hands a PRICED task to an agent, and it stops at a confirm card first. The Sales scan was the
  // other priced task until 2026-12-18; competitor research is the one left.
  const kind = "competitor_research";
  const countRuns = async () =>
    (await admin.from("cmo_runs").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("kind", kind)).count ?? 0;
  const before = await countRuns();
  await page.getByRole("textbox", { name: "Ask Ferreto" }).fill("Research what my competitors post on X");
  await page.getByRole("button", { name: "Send" }).click();
  // Nothing is queued before Approve, and the card names the price.
  const confirmCard = page.getByRole("group", { name: "Confirm" });
  await expect(confirmCard).toContainText("Research competitors", { timeout: 60_000 });
  expect(await countRuns()).toBe(before);
  await page.getByTestId("cmo-confirm-approve").click();
  await expect(page.locator("[data-role=cmo]").last()).toContainText("On it", { timeout: 60_000 });
  await expect.poll(countRuns, { timeout: 30_000 }).toBe(before + 1);

  // Video scripts left in wave 4b: the founder records their own video in the editor, and the chat orders no script.

  // Chat mới + lịch sử: cuộc vừa rồi nằm trong danh sách và mở lại được.
  await page.getByRole("button", { name: "New conversation" }).click();
  await expect(page.locator("[data-role=user]")).toHaveCount(0);
  await page.getByRole("button", { name: "Past conversations" }).click();
  await page.getByRole("menuitem", { name: /Remember: never mention pricing/ }).click();
  await expect(page.locator("[data-role=user]").first()).toContainText("never mention pricing");

  // H5: cột Results đọc số thật (post_metrics của bài đã "I posted it") và "What works now" của W7.
  const { data: posted } = await admin.from("content_items").select("id").eq("user_id", userId).eq("status", "published").limit(1);
  expect(posted?.length).toBe(1);
  await admin.rpc("cmo_save_metrics", { p_user: userId, p_rows: [{ item_id: posted![0]!.id, url: "https://x.com/paylane/status/1", views: 2400, likes: 31, replies: 5, reposts: 2 }] });
  await admin.rpc("cmo_save_insight", {
    p_user: userId,
    p_run: null,
    p_kind: "competitors",
    p_body: { accounts: [], hooks: [{ pattern: "Name the pain, then the shortcut", example: "Stop chasing invoices.", url: "https://x.com/freshbooks/status/9", lift: 6.2, why: "pain" }], formats: [], ideas: [], measured_at: new Date().toISOString() },
  });
  await page.reload();
  await expect(page.getByTestId("cmo-workspace")).toBeVisible();
  const results = page.locator("section[aria-labelledby='cmo-analytics-title']");
  await expect(results.locator(".cmo-tile-num", { hasText: "2,400" })).toBeVisible({ timeout: 30_000 });
  await expect(results.getByTestId("cmo-insight")).toContainText("Name the pain, then the shortcut");
  // SEO / Links chưa có nguồn thật: không hiện tab chỉ bật toast.
  await expect(results.getByRole("tab", { name: "SEO" })).toHaveCount(0);

  await admin.auth.admin.deleteUser(userId);
});
