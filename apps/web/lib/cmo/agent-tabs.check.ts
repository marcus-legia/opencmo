/**
 * The agent page's tabs:
 *
 *     cd apps/web && npx tsx lib/cmo/agent-tabs.check.ts
 */
import assert from "node:assert/strict";

import { AGENT_TAB_LABEL, agentTabHref, agentTabs, parseAgentTab } from "./agent-tabs";

const failures: string[] = [];
function check(label: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

check("every channel has the five; Reddit has rules and no numbers", () => {
  assert.deepEqual(agentTabs("x"), ["drafts", "composer", "calendar", "numbers", "settings"]);
  assert.deepEqual(agentTabs("facebook"), ["drafts", "composer", "calendar", "numbers", "settings"]);
  assert.deepEqual(agentTabs("reddit"), ["drafts", "composer", "calendar", "settings", "rules"]);
});

check("Drafts is the page itself", () => {
  assert.equal(agentTabHref("x", "drafts"), "/app/agents/x");
  assert.equal(agentTabHref("x", "calendar"), "/app/agents/x/calendar");
  assert.equal(agentTabHref("reddit", "rules"), "/app/agents/reddit/rules");
});

check("a segment names its tab, and nothing else does", () => {
  assert.equal(parseAgentTab(null, "x"), "drafts");
  assert.equal(parseAgentTab("numbers", "x"), "numbers");
  assert.equal(parseAgentTab("nope", "x"), null);
  // Rules exists for Reddit only: on any other channel the segment is not a tab, so the route 404s.
  assert.equal(parseAgentTab("rules", "x"), null);
  assert.equal(parseAgentTab("rules", "reddit"), "rules");
  // Reddit's API is closed, so there are no numbers to show: the segment is not a tab there.
  assert.equal(parseAgentTab("numbers", "reddit"), null);
});

check("every tab has a label", () => {
  for (const tab of agentTabs("reddit")) assert.ok(AGENT_TAB_LABEL[tab], `no label for ${tab}`);
});

if (failures.length) {
  console.error(`agent-tabs.check: ${failures.length} failed\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("agent-tabs.check: ok");
