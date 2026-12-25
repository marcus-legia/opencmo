import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import type { Project } from "../lib/clipping-types";
import { buildReview, reviewUntil } from "../lib/cmo/weekly-review";
import { sidewaysOverflow, signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/**
 * Session C's v2 pages (ui-build plan U5–U8). They exist only in a build with NEXT_PUBLIC_OPENCMO_UI=v2,
 * so the default suite (flag off) skips this file and keeps testing today's pages.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 pages are built only with NEXT_PUBLIC_OPENCMO_UI=v2");
// The drawer test opens /app, which sends a founder with no documents to Setup: run alone, the spec seeds one.
test.beforeAll(ensureOnboarded);

const PAGES: [string, string][] = [
  ["/app/analytics", "This week"],
  ["/app/research", "Competitors"],
  // The X agent's Drafts tab: the layout's head names the channel (2026-12-19).
  ["/app/agents/x", "X"],
  ["/app/studio", "Videos"],
  ["/app/library", "Library"],
  ["/app/settings", "Settings"],
];

for (const [path, heading] of PAGES) {
  test(`${path} renders on sample data without page scroll at 390 px`, async ({ page }) => {
    await signIn(page, state().users.a);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${path}?sample=1`);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    const overflow = await sidewaysOverflow(page);
    expect(overflow.width, `sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(390);
  });
}

test("Analytics shows the Sunday review saved for the founder, and a channel's own numbers do not", async ({ page }) => {
  const now = new Date();
  // Last week's Monday: the newest review the page may show.
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7) - 7));
  const week = monday.toISOString().slice(0, 10);
  const review = buildReview({
    week,
    until: reviewUntil(week),
    posts: [120, 100, 100, 90, 400].map((reach, i) => ({
      itemId: `r${i}`, platform: "x" as const, title: i === 4 ? "The one that worked" : `Post ${i}`,
      publishedAt: new Date(monday.getTime() + i * 3_600_000).toISOString(), pillar: null, format: null,
      reach, measuredAt: new Date(monday.getTime() + 5 * 86_400_000).toISOString(),
    })),
  });
  const admin = createClient(state().url, state().service, { auth: { persistSession: false } });
  const { error } = await admin.rpc("cmo_save_weekly_review", { p_user: state().users.a.id, p_run: null, p_week: week, p_body: review });
  expect(error).toBeNull();

  await signIn(page, state().users.a);
  await page.goto("/app/analytics");
  const card = page.getByTestId("weekly-review");
  await expect(card.getByRole("heading", { name: "Last week" })).toBeVisible();
  await expect(card).toContainText("The one that worked");
  if (process.env.REVIEW_SHOT) await page.screenshot({ path: process.env.REVIEW_SHOT, fullPage: true });
  await page.goto("/app/agents/x/numbers");
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByTestId("weekly-review")).toHaveCount(0);
});

test.describe("the time zone", () => {
  test.use({ timezoneId: "Asia/Ho_Chi_Minh" });

  // Chrome still calls it by its older name; other browsers use the new one.
  const VIETNAM = /^Asia\/(Saigon|Ho_Chi_Minh) browser$/;

  test("follows the device until the founder chooses one, and can go back to automatic", async ({ page }) => {
    const admin = createClient(state().url, state().service, { auth: { persistSession: false } });
    const user = state().users.a;
    const zone = async () => {
      const { data } = await admin.from("profiles").select("timezone, timezone_source").eq("id", user.id).single();
      return `${data?.timezone} ${data?.timezone_source}`;
    };
    const { data: before } = await admin.from("profiles").select("timezone, timezone_source").eq("id", user.id).single();
    await admin.from("profiles").update({ timezone: "UTC", timezone_source: "default" }).eq("id", user.id);
    try {
      await signIn(page, user);
      await page.goto("/app/settings");
      await expect.poll(zone).toMatch(VIETNAM);
      const select = page.getByLabel("Your time zone");
      const save = page.getByRole("region", { name: "Planning" }).getByRole("button", { name: "Save" });
      await expect(select).toHaveValue("auto");
      await expect(select.locator("option:checked")).toHaveText(/^Automatic: Asia\/(Saigon|Ho_Chi_Minh) \(UTC\+7\)$/);
      if (process.env.ZONE_SHOT) await page.screenshot({ path: process.env.ZONE_SHOT, fullPage: true });

      await select.selectOption("Europe/Paris");
      await save.click();
      await expect.poll(zone).toBe("Europe/Paris founder");
      await page.reload();
      await expect(select).toHaveValue("Europe/Paris");
      expect(await zone(), "opening the app does not undo the choice").toBe("Europe/Paris founder");

      await select.selectOption("auto");
      await save.click();
      await expect.poll(zone).toMatch(VIETNAM);
    } finally {
      await admin.from("profiles").update(before!).eq("id", user.id);
    }
  });
});

test("Brain and the old Library tabs open as panes of the Context drawer over the feed", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [from, to, title] of [
    ["/app/brain", "/app?doc=plan", "This week's plan"],
    ["/app/brain?tab=memory", "/app?doc=learned", "What it learned"],
    ["/app/library?tab=business", "/app?doc=product", "Product"],
    ["/app/library?tab=voice", "/app?doc=voice", "Voice"],
    ["/app/library?tab=skills", "/app?doc=skills", "Skills"],
    ["/app/library?edit=competitors", "/app?doc=competitors&edit=1", "Competitors"],
  ] as const) {
    await page.goto(from);
    // The URL must end with `to` exactly: every regex metacharacter in it escaped, backslash included.
    await expect(page).toHaveURL(new RegExp(`${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    // `.first()`: during the client navigation from the old route the outgoing feed can still be mounted for a frame.
    await expect(page.getByTestId("v2-dashboard").first()).toBeAttached();
  }
  // The drawer's own list reaches every pane without leaving the feed.
  await page.getByRole("dialog", { name: "Competitors" }).press("Escape");
  await page.goto("/app?doc=product");
  await page.getByRole("button", { name: /^This week's plan/ }).click();
  await expect(page).toHaveURL(/\/app\?doc=plan$/);
  await expect(page.getByRole("dialog", { name: "This week's plan" })).toContainText("Orders");
});

test("old project routes redirect to Studio", async ({ page }) => {
  await signIn(page, state().users.a);
  const id = "55555555-5555-4555-8555-555555555555";
  await page.goto("/app/projects");
  await expect(page).toHaveURL(/\/app\/studio$/);
  await page.goto(`/app/projects/${id}`);
  await expect(page).toHaveURL(new RegExp(`/app/studio\\?item=${id}$`));
  await page.goto(`/app/jobs/${id}`);
  await expect(page).toHaveURL(new RegExp(`/app/studio\\?item=${id}$`));
  // `/app/brand` opens the Brand document in the Context drawer over the feed (wave 3 A4).
  await page.goto("/app/brand");
  await expect(page).toHaveURL(/\/app\?doc=brand$/);
});

// Ported from projects-delete.spec.ts: Studio must keep the old page's delete guarantees.
const project: Project = {
  id: "55555555-5555-4555-8555-555555555555",
  source_name: "Disposable video",
  title: "Remove me",
  favorite: false,
  status: "done",
  stage: "done",
  duration: 90,
  clips_requested: 1,
  error: null,
  created_at: "2026-09-21T00:00:00.000Z",
  finished_at: "2026-09-21T00:01:00.000Z",
  attempt_started_at: "2026-09-21T00:00:00.000Z",
  has_transcript: false,
  settings: { aspect: "9:16", layout: "auto", captions: true },
  clips: [],
};

/** Projects.dc.html: a project opens its drawer, where Delete takes two taps. */
async function deleteFromMenu(page: import("@playwright/test").Page) {
  await page.getByTestId("studio-item").filter({ hasText: "Remove me" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("button", { name: "Delete", exact: true }).click();
  await drawer.getByRole("button", { name: "Delete? Tap again" }).click();
}

test("Studio deletes an upload only after the second tap and the server's answer", async ({ page }) => {
  await signIn(page, state().users.a);
  let visible = true;
  await page.route("**/api/v1/projects?*", (route) => route.fulfill({ json: { items: visible ? [project] : [], next_cursor: null } }));
  let deletes = 0;
  await page.route(`**/api/v1/projects/${project.id}`, async (route) => {
    // The drawer reads the project when it opens; only the second tap deletes.
    if (route.request().method() === "GET") return route.fulfill({ json: project });
    expect(route.request().method()).toBe("DELETE");
    deletes += 1;
    visible = false;
    await route.fulfill({ json: { deleted: true } });
  });

  await page.goto("/app/studio?kind=upload");
  await expect(page.getByText("Remove me", { exact: true })).toBeVisible();
  await deleteFromMenu(page);
  await expect(page.getByText("Remove me", { exact: true })).toHaveCount(0);
  expect(deletes).toBe(1);
});

test("a delayed search response cannot bring a deleted upload back", async ({ page }) => {
  await signIn(page, state().users.a);
  let releaseSearch!: () => void;
  let searchStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    searchStarted = resolve;
  });
  const release = new Promise<void>((resolve) => {
    releaseSearch = resolve;
  });
  await page.route("**/api/v1/projects?*", async (route) => {
    if (new URL(route.request().url()).searchParams.has("q")) {
      searchStarted();
      await release;
    }
    await route.fulfill({ json: { items: [project], next_cursor: null } });
  });
  await page.route(`**/api/v1/projects/${project.id}`, (route) => route.fulfill({ json: route.request().method() === "GET" ? project : { deleted: true } }));

  await page.goto("/app/studio?kind=upload");
  await expect(page.getByText("Remove me", { exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search videos, shorts, uploads" }).fill("Remove");
  await started;
  await deleteFromMenu(page);
  await expect(page.getByText("Remove me", { exact: true })).toHaveCount(0);
  const response = page.waitForResponse((r) => r.url().includes("/api/v1/projects?") && r.url().includes("q="));
  releaseSearch();
  await response;
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await expect(page.getByText("Remove me", { exact: true })).toHaveCount(0);
});

// Ported from isolation.spec.ts: B cannot open A's upload, by API or through Studio's drawer.
test("user B cannot open user A's upload in Studio", async ({ page }) => {
  const { users, url, service } = state();
  const created = await page.request.post(`${url}/rest/v1/jobs`, {
    headers: { apikey: service, authorization: `Bearer ${service}`, "content-type": "application/json", prefer: "return=representation" },
    data: { user_id: users.a.id, source_url: `storage://${users.a.id}/isolation-v2.mp4`, status: "done", stage: "done", clips_requested: 1 },
  });
  const [job] = await created.json();

  await signIn(page, users.b);
  const api = await page.request.get(`/api/v1/projects/${job.id}`);
  expect(api.status()).toBe(404);

  await page.goto(`/app/studio?item=${job.id}`);
  await expect(page.getByText("This item is no longer in Studio.")).toBeVisible();
});
