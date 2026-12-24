import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";
import { seedCoreDraft } from "./ui-v2-seed";

/**
 * A decision made on one device shows on the other by itself (owner, 2026-12-24): the agent's Drafts and Calendar listen
 * to the work's own tables, as the Feed already did. Nothing here reloads the watching page.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

/** Marks the document, so a reload, which would also show the change, cannot pass for a live update. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { kept: boolean }).kept = true));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { kept?: boolean }).kept === true);
/** The realtime channel is open once the server has answered its join. */
const listening = (page: Page) =>
  page.waitForEvent("websocket", (ws) => ws.url().includes("/realtime/")).then((ws) => ws.waitForEvent("framereceived", (f) => String(f.payload).includes("Subscribed to PostgreSQL")));

for (const [name, path] of [
  ["Drafts", "/app/agents/x"],
  ["Calendar", "/app/agents/x/calendar"],
] as const) {
  test(`${name} follows an approval made on another device`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const { user } = await seedCoreDraft();
    await signIn(page, user);
    const open = listening(page);
    await page.goto(path);
    const waiting = name === "Drafts" ? page.getByTestId("writer-section-new") : page.getByTestId("calendar-waiting-draft");
    await expect(waiting.first()).toBeVisible();
    await open;
    await mark(page);

    const other = await browser.newContext();
    const phone = await other.newPage();
    await signIn(phone, user);
    await phone.goto("/app/agents/x");
    await phone.getByTestId("approval-card").getByRole("button", { name: /^Approve/ }).first().click();

    await expect(waiting).toHaveCount(0, { timeout: 20_000 });
    expect(await kept(page)).toBe(true);
    await other.close();
  });
}

test("until the agent is read its panel says nothing about it, and a failed read offers another try", async ({ page }) => {
  const { user } = await seedCoreDraft();
  await signIn(page, user);
  let answer: "wait" | "fail" | "real" = "wait";
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/api/v1/screens/dashboard*", async (route) => {
    if (answer === "wait") await held;
    if (answer === "fail") return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"internal","message":"no"}}' });
    return route.continue();
  });
  await page.goto("/app/agents/x");
  const panel = page.getByTestId("agent-panel");
  await expect(panel).toHaveAttribute("aria-busy", "true");
  await expect(panel).not.toContainText("Nothing connected yet");
  await expect(panel).not.toContainText("Off");
  await expect(panel.getByRole("button", { name: "More posts" })).toHaveCount(0);

  answer = "fail";
  release();
  await expect(panel.getByRole("alert")).toBeVisible();
  answer = "real";
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel).toContainText("@founder");
  await expect(panel.getByTestId("agent-active")).toBeChecked();
});
