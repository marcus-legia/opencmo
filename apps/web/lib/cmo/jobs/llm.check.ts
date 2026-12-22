/**
 * What each Claude model is asked with, and what happens when it answers with JSON that never matched:
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/llm.check.ts
 *
 * No network: `fetch` is stubbed and each request body is read back.
 */
import assert from "node:assert/strict";

import { z } from "zod";

process.env.ANTHROPIC_API_KEY = "test-key";
delete process.env.OPENCMO_AGENT_FAKE;

type Sent = { model: string; output_config?: { effort?: string }; fallbacks?: unknown };
const sent: Sent[] = [];
let answers: { stop_reason: string; content: unknown[] }[] = [];
const ok = { stop_reason: "end_turn", content: [{ type: "text", text: '{"line":"Hello."}' }] };

globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const body = JSON.parse(String(init?.body)) as Sent;
  sent.push(body);
  const next = answers.shift() ?? ok;
  return new Response(
    JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 }, ...next }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}) as typeof fetch;

async function main() {
  const { structured, LlmError } = await import("./llm");
  let billed = 0;
  const ask = (agent: Parameters<typeof structured>[0]["agent"]) =>
    structured({ agent, system: "s", prompt: "p", schema: z.object({ line: z.string() }), label: "t", failure: "It failed.", onUsage: () => void billed++ });

  // Sonnet 5.6 writes the posts and Opus 5.6 the first lines: both at medium effort, with the server-side fallback.
  assert.deepEqual(await ask("x_writer"), { line: "Hello." });
  assert.deepEqual(await ask("hook_writer"), { line: "Hello." });
  assert.deepEqual(sent.map((s) => [s.model, s.output_config?.effort, s.fallbacks]), [
    ["claude-sonnet-5-6", "medium", "default"],
    ["claude-opus-5-6", "medium", "default"],
  ]);

  // Models after 5.5 can stop with JSON that never matched the schema: asked once more, and both calls are counted.
  sent.length = 0;
  billed = 0;
  answers = [{ stop_reason: "schema_enforcement_failed", content: [{ type: "text", text: '{"line":' }] }];
  assert.deepEqual(await ask("x_writer"), { line: "Hello." });
  assert.deepEqual([sent.length, billed], [2, 2], "one retry, both billed");

  // Never a third time, and never a half-written answer.
  sent.length = 0;
  answers = Array.from({ length: 3 }, () => ({ stop_reason: "schema_enforcement_failed", content: [] }));
  await assert.rejects(ask("x_writer"), (e) => e instanceof LlmError && e.message === "It failed.");
  assert.equal(sent.length, 2);

  // Cut off, refused, or JSON of another shape: the founder's sentence, with no retry.
  for (const bad of [{ stop_reason: "max_tokens", content: ok.content }, { stop_reason: "refusal", content: [] }, { stop_reason: "end_turn", content: [{ type: "text", text: '{"other":1}' }] }]) {
    sent.length = 0;
    answers = [bad];
    await assert.rejects(ask("x_writer"), (e) => e instanceof LlmError && e.message === "It failed.", bad.stop_reason);
    assert.equal(sent.length, 1);
  }
  console.log("llm: models, effort, fallback and the one retry hold");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
