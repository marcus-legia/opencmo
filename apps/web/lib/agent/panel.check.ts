/**
 * The CMO chat opens screens in column 3 (`view.open`) and tells the model which screen is open.
 *
 *     NODE_OPTIONS=--conditions=react-server tsx lib/agent/panel.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@/lib/api/handler";

import { CMO_TOOL_SPECS, TAINT_GATED_TOOLS, runCmoTool } from "./cmo-tools";
import { panelHref, PANEL_SCREENS, screenContextText, screenOfPath, targetIds } from "./panel";

const RUN = "7f1e2d3c-4b5a-4968-8776-655443322110";

async function main() {
  // Every rail screen can be opened, and opens the rail's own path.
  assert.deepEqual([...PANEL_SCREENS].sort(), ["analytics", "brain", "dashboard", "library", "research", "settings", "studio", "writer"]);
  assert.equal(panelHref({ screen: "writer" }), "/app");
  assert.equal(panelHref({ screen: "dashboard", ids: [RUN] }), "/app");
  // The tab goes in the key the screen reads; a screen without tabs ignores it.
  assert.equal(panelHref({ screen: "writer", tab: "thread" }), "/app?kind=thread");
  assert.equal(panelHref({ screen: "analytics", tab: "leads" }), "/app/analytics");

  // Anything that does not validate never moves the panel: unknown screens, paths, odd tabs, non-uuid ids.
  for (const bad of [undefined, null, "writer", { screen: "editor" }, { screen: "/admin" }, { screen: "writer", tab: "a&b=c" }, { screen: "writer", ids: ["x"] }, { screen: "writer", ids: Array(21).fill(RUN) }]) {
    assert.equal(panelHref(bad), null, JSON.stringify(bad));
  }

  // Paths back to screens, by the rail's segments.
  assert.equal(screenOfPath("/app"), "dashboard");
  assert.equal(screenOfPath("/app/inbox/abc"), "dashboard");
  assert.equal(screenOfPath("/app/agents/x"), "writer");
  assert.equal(screenOfPath("/app/billing"), "settings");
  assert.equal(screenOfPath("/app/projects/1/clips/2"), "studio");
  assert.equal(screenOfPath("/app/editor/123"), null, "the editor has its own Assistant");
  assert.equal(screenOfPath("/app/setup"), null);
  assert.equal(screenOfPath("/login"), null);

  // The context line holds only the screen name and ids.
  assert.equal(screenContextText(undefined), "");
  const line = screenContextText({ name: "research", ids: [RUN] });
  assert.ok(line.startsWith("<on_screen>") && line.includes("research screen") && line.includes(RUN), line);

  // open_screen: a tool the model calls; it reads nothing, writes nothing, and its result carries `view.open`.
  assert.ok(CMO_TOOL_SPECS.some((spec) => spec.name === "open_screen"));
  // Added after the earlier tools: the tool list is the head of the prompt cache (decisions came later still).
  const names = CMO_TOOL_SPECS.map((spec) => spec.name);
  assert.ok(names.indexOf("open_screen") > names.indexOf("update_document"), "open_screen after the older tools");
  const noDb = null as unknown as SupabaseClient;
  const opened = await runCmoTool(noDb, "open_screen", { screen: "research", ids: [RUN] });
  assert.ok(opened.ok);
  assert.deepEqual(opened.view, { open: { screen: "research", ids: [RUN] } });
  assert.equal(panelHref(opened.view?.open), "/app/research");
  const wrong = await runCmoTool(noDb, "open_screen", { screen: "editor" });
  assert.ok(!wrong.ok && wrong.content.includes("INVALID_INPUT"));
  assert.equal(wrong.view, undefined);

  // A refused write is a tool error the model can explain, never an exception that ends the turn (review R1).
  const profiles = { select: () => profiles, maybeSingle: async () => ({ data: { timezone: "UTC" }, error: null }) };
  const refusing = { from: () => profiles, rpc: async () => ({ data: null, error: { message: "This week's goal is already approved. Edit it on the goal card.", code: "P0001" } }) } as unknown as SupabaseClient;
  const goal = await runCmoTool(refusing, "set_week_goal", { week: "this", goal: "Post five times", metric: "posts", target: 5 });
  assert.ok(!goal.ok, "refused, not thrown");
  assert.match(goal.content, /already approved/);
  // Inherited keys are not fields: no TypeError from `in`.
  for (const key of ["constructor", "__proto__", "toString"]) {
    const outcome = await runCmoTool(noDb, "update_document", { kind: "product", fields_json: `{"${key}":"x"}` });
    assert.ok(!outcome.ok && outcome.content.includes("INVALID_INPUT"), key);
  }

  // The editor handoff (plan 2026-11-02): a clip id and a request, both checked; the send flag needs a request.
  const CLIP = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  assert.equal(panelHref({ editor: { clip_id: CLIP } }), `/app/editor/${CLIP}`);
  assert.equal(panelHref({ editor: { clip_id: CLIP, prompt: "Add captions & cut the pauses", send: true } }), `/app/editor/${CLIP}?ask=Add+captions+%26+cut+the+pauses&send=1`);
  assert.equal(panelHref({ editor: { clip_id: CLIP, send: true } }), `/app/editor/${CLIP}`, "nothing to send without a request");
  for (const bad of [{ editor: { clip_id: "../admin" } }, { editor: { clip_id: CLIP, prompt: "x".repeat(2001) } }, { editor: {} }]) {
    assert.equal(panelHref(bad), null, JSON.stringify(bad).slice(0, 80));
  }
  // A website to scan opens the Business page, where the founder confirms what was read (owner, 2026-12-22).
  assert.equal(panelHref({ scan: "brightnest.com" }), "/app/business?scan=brightnest.com");
  assert.equal(panelHref({ scan: "https://brightnest.com/a?b=c&d" }), "/app/business?scan=https%3A%2F%2Fbrightnest.com%2Fa%3Fb%3Dc%26d");
  assert.equal(panelHref({ scan: "" }), null);
  assert.deepEqual(targetIds({ scan: "brightnest.com" }), []);
  const scan = await runCmoTool(noDb, "scan_website", { url: "brightnest.com" });
  assert.equal(scan.ok, true);
  assert.equal(panelHref(scan.view?.open), "/app/business?scan=brightnest.com");
  assert.match(scan.content, /confirm/i, "the model knows nothing is saved yet");
  assert.equal((await runCmoTool(noDb, "scan_website", { url: "x" })).ok, false);
  assert.ok(TAINT_GATED_TOOLS.has("scan_website"), "a page the chat read cannot choose the website to scan");
  assert.deepEqual(targetIds({ editor: { clip_id: CLIP } }), []);
  assert.deepEqual(targetIds({ screen: "writer", ids: [RUN] }), [RUN]);

  console.log("panel.check ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
