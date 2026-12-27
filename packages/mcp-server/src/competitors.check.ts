/**
 * Checks of the competitors and notes groups, as production runs them with `OPENCMO_WATCH=1` and the editor off. With the
 * switch off, `customers.check.ts` shows that none of them is offered. Whose rows are read: `supabase/tests/411_*`.
 */

import assert from "node:assert/strict";

process.env.OPENCMO_MCP_CONFIRM_KEY = "check-confirm-key-check-confirm-key";
// Read when the groups register, so before they are imported.
process.env.VERCEL_ENV = "production";
process.env.OPENCMO_WATCH = "1";
delete process.env.OPENCMO_EDITOR;

const ID = "33333333-3333-4333-8333-333333333333";
const MINE = ["list_competitors", "watch_competitor", "stop_watching", "whats_changed", "find_competitor_customers", "add_note"];

async function main() {
  const { registry } = await import("./registry");
  const { callTool, describeTool, INSTRUCTIONS, instructions } = await import("./server");

  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let answers: Record<string, unknown> = {};
  const ctx = {
    userId: "11111111-1111-4111-8111-111111111111",
    supabase: {
      rpc: async (name: string, args: Record<string, unknown>) => (calls.push({ name, args }), { data: answers[name] ?? null, error: null }),
      from: (table: string) => assert.fail(`read ${table}`),
    } as never,
  };
  const tools = await registry.tools(ctx);
  const names = tools.map((tool) => tool.name);
  for (const name of MINE) assert.ok(names.includes(name), `${name} is offered`);
  assert.ok(!names.some((name) => /send|unblock/.test(name)), "no tool sends an email or lifts a block");
  const hints = (name: string) => describeTool(tools.find((tool) => tool.name === name)!).annotations;
  for (const name of ["list_competitors", "whats_changed", "find_competitor_customers"]) assert.equal(hints(name)?.readOnlyHint, true, `${name} only reads`);
  assert.equal(hints("stop_watching")?.destructiveHint, true);
  assert.match(INSTRUCTIONS, /whats_changed/);
  assert.doesNotMatch(instructions(false, false), /competitor/, "switched off, nothing is said about it");

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    calls.length = 0;
    const result = await callTool(tools.find((tool) => tool.name === name)!, args, ctx);
    return { error: result.isError === true, text: String((result.content[0] as { text: string }).text) };
  };

  // An account without credits hears why, on reads and on writes, and nothing else is asked of the database.
  const inputs: Record<string, Record<string, unknown>> = { watch_competitor: { website: "rival.com" }, stop_watching: { id: ID }, add_note: { who: ID, note: "x" } };
  answers = { rate_limit_hit: true, outreach_open: false };
  for (const name of MINE) {
    const said = await call(name, inputs[name]);
    assert.ok(said.error && /Add credits to open your competitors/.test(said.text), name);
    assert.deepEqual(calls.map((c) => c.name), ["rate_limit_hit", "outreach_open"], name);
  }

  // A note goes on the person the database names, signed as Claude's.
  answers = { rate_limit_hit: true, outreach_open: true, outreach_note_add: ID };
  assert.match((await call("add_note", { who: "nobody.com", note: "x" })).text, /Nobody on the list/);
  assert.ok(!calls.some((c) => c.name === "outreach_note_add"));
  answers.outreach_book_person = { id: ID, name: "Oak Dental", site: "oakdental.com", stage: "sent" };
  assert.equal((await call("add_note", { who: "oakdental.com", note: " Call after March. " })).error, false);
  assert.deepEqual(calls.at(-1), { name: "outreach_note_add", args: { p_person: ID, p_body: "Call after March.", p_via: "claude" } });

  console.log("competitors: 6 tools behind OPENCMO_WATCH, closed without credits.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
