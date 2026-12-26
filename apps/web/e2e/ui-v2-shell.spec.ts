import { mkdirSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { sidewaysOverflow, signIn, state } from "./helpers";
import { ensureOnboarded } from "./ui-v2-seed";

/**
 * The Today frame (docs/design/today-canvas, PR #189): no rail and no tab strip. Each screen wears its artboard's top
 * bar; the CMO chat is the feed's right column, folded to an "Ask" rail on the other views, one chat that lives across screens; Logs open
 * over any screen; the editor's Assistant takes the right column. Runs with `npm run test:e2e:v2`.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");
test.beforeAll(ensureOnboarded);

const OUT = join(__dirname, "..", "..", "..", "docs", "shots", "2026-10-30-three-column-shell-shots");

test("the top bars move between views and agent pages; the chat is open on the feed and folds elsewhere", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app?sample=1");
  const chat = page.locator("#v2-chat");
  await expect(page.getByTestId("v2-dashboard").filter({ visible: true })).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Ask Ferreto" })).toBeVisible();

  // Feed → Analytics through the bar the views share (Post folded into the agent pages on 2026-12-19).
  const views = page.getByRole("banner").getByRole("navigation", { name: "View" });
  await expect(views.getByRole("link", { name: "Feed" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "Analytics" }).click();
  await expect(page).toHaveURL(/\/app\/analytics/);
  // Off the Feed the chat folds to the "Ask" rail; it opens on demand and folds again.
  const rail = chat.getByRole("button", { name: "Open the chat" });
  await expect(rail).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Ask Ferreto" })).toBeHidden();
  await expect(page.getByRole("separator", { name: "Resize the chat" })).toHaveCount(0);
  await rail.click();
  await expect(chat.getByRole("textbox", { name: "Ask Ferreto" })).toBeFocused();
  await chat.getByRole("button", { name: "Fold the chat" }).click();
  await expect(views.getByRole("link", { name: "Analytics" })).toHaveAttribute("aria-current", "page");
  await expect(rail).toBeVisible();

  // Feed leads back from any view (Sales was the fourth until 2026-12-18).
  await expect(page.getByRole("complementary", { name: "Context" })).toBeVisible();
  await views.getByRole("link", { name: "Feed" }).click();
  await expect(page).toHaveURL(/\/app(\?|$)/);
  await expect(page.getByTestId("v2-dashboard").filter({ visible: true })).toBeVisible();

  // Logs open over the screen and close again.
  await page.getByRole("banner").getByRole("button", { name: "Logs" }).click();
  const logs = page.getByRole("dialog", { name: "Logs" });
  await expect(logs).toBeVisible();
  await logs.getByRole("button", { name: "Close" }).first().click();
  await expect(logs).toHaveCount(0);

  // Autopilot's switch on the bar (sample settings: on for X): one press and every post waits for Approve.
  const autopilot = page.getByRole("banner").getByTestId("autopilot-switch");
  await expect(autopilot).toHaveAttribute("aria-pressed", "true");
  await autopilot.click();
  await expect(autopilot).toHaveAttribute("aria-pressed", "false");
  await expect(autopilot).toContainText("Autopilot off");
});

test("the sidebar leads to every agent, marks the one on screen, and its phone sheet closes behind a link", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app?sample=1");
  const side = page.getByRole("complementary", { name: "Context" });
  const agents = side.getByRole("navigation", { name: "Agents" });
  await expect(agents.getByRole("link")).toHaveText([/^Email/, /^X/, /^Threads/, /^LinkedIn/, /^Facebook/, /^Reddit/]);
  // The sample week: LinkedIn is paused with two drafts, Facebook has no Page.
  await expect(agents.getByTestId("context-agent-linkedin")).toContainText("Paused");
  await expect(agents.getByTestId("context-agent-linkedin")).toContainText("2 drafts wait");
  await expect(agents.getByTestId("context-agent-facebook")).toContainText("Needs a Page");

  await agents.getByTestId("context-agent-x").click();
  await expect(page).toHaveURL(/\/app\/agents\/x$/);
  await expect(agents.getByTestId("context-agent-x")).toHaveAttribute("aria-current", "page");
  await expect(agents.getByTestId("context-agent-email")).not.toHaveAttribute("aria-current", "page");

  // From one agent to another the layout segment stays `agents`, so the link itself has to close the sheet.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("banner").getByRole("button", { name: "Context" }).click();
  await agents.getByTestId("context-agent-threads").click();
  await expect(page).toHaveURL(/\/app\/agents\/threads$/);
  await expect(side).toBeHidden();
});

test("the feed's Context and chat columns resize by drag and keyboard, and keep their width across a reload", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app?sample=1");
  await expect(page.getByTestId("v2-dashboard").filter({ visible: true })).toBeVisible();
  const width = (selector: string) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width));

  const chatSash = page.getByRole("separator", { name: "Resize the chat" });
  await expect(chatSash).toHaveAttribute("aria-valuenow", "380");
  await chatSash.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(chatSash).toHaveAttribute("aria-valuenow", "412");
  expect(await width("#v2-chat")).toBe(412);

  const leftSash = page.getByRole("separator", { name: "Resize the context column" });
  const box = (await leftSash.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => width("#td-context")).toBe(348);

  await page.reload();
  await expect(page.getByTestId("v2-dashboard").filter({ visible: true })).toBeVisible();
  expect(await width("#v2-chat")).toBe(412);
  expect(await width("#td-context")).toBe(348);

  // Enter puts a column back to its default.
  await chatSash.focus();
  await page.keyboard.press("Enter");
  await expect(chatSash).toHaveAttribute("aria-valuenow", "380");
  await leftSash.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => width("#td-context")).toBe(288);
});

test("the chat keeps its draft across screens, and ?ask=1 puts the cursor in it", async ({ page }) => {
  await signIn(page, state().users.a);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app?sample=1");
  const chat = page.locator("#v2-chat");
  const input = chat.getByRole("textbox", { name: "Ask Ferreto" });
  await input.fill("Plan a launch week");
  await page.getByRole("banner").getByRole("navigation", { name: "View" }).getByRole("link", { name: "Analytics" }).click();
  await expect(page).toHaveURL(/\/app\/analytics/);
  // Folded, not unmounted: opening the rail shows the same draft.
  await chat.getByRole("button", { name: "Open the chat" }).click();
  await expect(input).toHaveValue("Plan a launch week");

  await page.goto("/app?ask=1&sample=1");
  await expect(input).toBeFocused();
  await expect(page).not.toHaveURL(/ask=1/);
});

test("look: the frame at 1440, 1280, 1024 and 390, with no serious axe violation", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await signIn(page, state().users.a);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [name, path, ready] of [
    ["dashboard", "/app?sample=1", "v2-dashboard"],
    ["writer", "/app/agents/x?sample=1", "v2-writer"],
  ] as const) {
    for (const width of [1440, 1280, 1024, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : width === 1024 ? 768 : 900 });
      await page.goto(path);
      // Visible only: during a navigation the outgoing page can briefly share the DOM with the new one.
      await expect(page.getByTestId(ready).filter({ visible: true })).toBeVisible();
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      const overflow = await sidewaysOverflow(page);
      expect(overflow.width, `${name} @ ${width}, sideways scroll from: ${overflow.culprits.join("; ")}`).toBeLessThanOrEqual(width);
      await page.screenshot({ path: join(OUT, `${name}-${width}.png`) });
    }
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/app/agents/x?sample=1");
  await page.locator("#v2-chat").getByRole("button", { name: "Open the chat" }).click();
  await expect(page.locator("#v2-chat").getByRole("textbox", { name: "Ask Ferreto" })).toBeVisible();
  await page.screenshot({ path: join(OUT, "writer-1024-chat.png") });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app?sample=1");
  await expect(page.getByTestId("v2-dashboard").filter({ visible: true })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("the editor wears its artboard: Feed back, the Assistant in the right column, the CMO chat on the way back", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await signIn(page, state().users.a);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/studio");
  await page.getByTestId("studio-new").click();
  await page.getByTestId("new-slideshow").click();
  await expect(page).toHaveURL(/\/app\/editor\/[0-9a-f-]{36}/);

  const editor = page.getByTestId("editor-v2");
  await expect(editor).toBeVisible();
  // Editor.dc.html: the editor's own top bar, no frame bar above it.
  await expect(page.getByRole("banner").filter({ has: page.getByTestId("editor-home") })).toBeVisible();

  // One chat on screen: the clip's Assistant in the right column, none inside the editor.
  const column = page.getByRole("complementary", { name: "Assistant" });
  await expect(column.locator(".ed2-asst")).toBeVisible();
  await expect(editor.locator(".ed2-agent")).toBeHidden();
  await page.screenshot({ path: join(OUT, "editor-1440.png") });

  for (const [width, height] of [[1280, 800], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await expect(editor).toBeVisible();
    await page.screenshot({ path: join(OUT, `editor-${width}.png`) });
  }

  // "Feed" saves and goes back; the CMO chat is the feed's column again.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("editor-home").click();
  await expect(page).toHaveURL(/\/app(\?|$)/);
  await expect(page.locator("#v2-chat").getByRole("textbox", { name: "Ask Ferreto" })).toBeVisible();
});
