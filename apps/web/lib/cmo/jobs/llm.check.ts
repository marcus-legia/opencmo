/**
 * What each Claude model is asked with, and what happens when it answers with JSON that never matched:
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/llm.check.ts
 *
 * No network: `fetch` is stubbed and each request body is read back.
 */
import assert from "node:assert/strict";

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

process.env.ANTHROPIC_API_KEY = "test-key";
delete process.env.OPENCMO_AGENT_FAKE;

type Sent = { model: string; output_config?: { effort?: string }; fallbacks?: unknown };
const sent: Sent[] = [];
/** Set: Anthropic refuses every call with this. */
let refusal: { status: number; message: string } | null = null;
/** Requests to Resend: the key that makes Resend send one email once. */
const mails: { key: string | null; to: string[]; subject: string }[] = [];
let resendDown = false;
let answers: { stop_reason: string; content: unknown[] }[] = [];
const ok = { stop_reason: "end_turn", content: [{ type: "text", text: '{"line":"Hello."}' }] };

globalThis.fetch = (async (url: unknown, init?: { body?: unknown; headers?: HeadersInit }) => {
  if (String(url).startsWith("https://api.resend.com/")) {
    if (resendDown) return new Response("{}", { status: 500 });
    mails.push({ key: new Headers(init?.headers).get("idempotency-key"), ...(JSON.parse(String(init?.body)) as { to: string[]; subject: string }) });
    return new Response('{"id":"mail"}', { status: 200 });
  }
  if (refusal) {
    return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: refusal.message } }), {
      status: refusal.status,
      headers: { "content-type": "application/json" },
    });
  }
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
  // No credit: the founder hears whose fault it is, and we get one email a day however many calls fail.
  const { AiDownError, notChargedMessage } = await import("./llm-error");
  const { forgetOutOfCredit, tellOwnerOutOfCredit } = await import("@/lib/notify/ai-credit");
  const { clearHealth } = await import("@/lib/llm-health");
  Object.assign(process.env, { RESEND_API_KEY: "re_test", OPENCMO_EMAIL_LIVE: "1" });
  const down = (e: unknown) => e instanceof AiDownError && /on our side/.test(e.message) && !/minute/.test(e.message) && /you were not charged/.test(notChargedMessage(e));
  refusal = { status: 400, message: "Your credit balance is too low to access the Anthropic API." };
  resendDown = true;
  await assert.rejects(ask("sales"), down, "an email that fails changes nothing for the founder");
  assert.equal(mails.length, 0);
  resendDown = false;
  forgetOutOfCredit();
  await Promise.all([assert.rejects(ask("sales"), down), assert.rejects(ask("x_writer"), down)]);
  await assert.rejects(ask("sales"), down);
  assert.equal(mails.length, 1, "one email for three failures");
  assert.deepEqual(mails[0]!.to, ["support@ferreto.io"]);
  // Another server instance remembers nothing: the same key, so Resend sends it once. The next day has its own.
  forgetOutOfCredit();
  await assert.rejects(ask("sales"), down);
  assert.equal(mails[1]!.key, mails[0]!.key);
  const credit = Anthropic.APIError.generate(402, undefined, "x", new Headers());
  await tellOwnerOutOfCredit(credit, undefined, Date.now() + 86_400_000);
  assert.equal(mails.length, 3);
  assert.notEqual(mails[2]!.key, mails[0]!.key);

  // A refused key is our fault too, but it is not about credit; a busy Claude is neither.
  forgetOutOfCredit();
  mails.length = 0;
  refusal = { status: 401, message: "invalid x-api-key" };
  await assert.rejects(ask("sales"), down);
  // An agent on a key of its own: that account is not the one the email is about.
  process.env.CMO_AGENT_SALES_API_KEY = "own";
  refusal = { status: 400, message: "Your credit balance is too low to access the Anthropic API." };
  await assert.rejects(ask("sales"), down);
  delete process.env.CMO_AGENT_SALES_API_KEY;
  assert.equal(mails.length, 0);
  refusal = null;
  clearHealth();
  console.log("llm: models, effort, fallback and the one retry hold");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
