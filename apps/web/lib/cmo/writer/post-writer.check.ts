/**
 * Swapping the model that writes posts is one entry and one env variable:
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/writer/post-writer.check.ts
 */
import assert from "node:assert/strict";

import { chosenWriter, claudeWriter, POST_WRITER_MODELS, writePost, type PostBrief, type PostWriter } from "./post-writer";

const brief: PostBrief = { agent: "x_writer", label: "X", spark: "A pricing page nobody understood", format: null, system: "SYSTEM", prompt: "CONTEXT" };
const answers = (text: string) => ({ calls: [] as { agent: string; prompt: string }[], text });

async function main() {
  const said = answers("From Claude.");
  const think = (async (call: { agent: string; prompt: string; onUsage?: (u: { model: string }) => void }) => {
    said.calls.push({ agent: call.agent, prompt: call.prompt });
    call.onUsage?.({ model: "claude-sonnet-5-6" });
    return { text: said.text, rationale: "Why now." };
  }) as never;
  const clean = () => [];

  // Claude, the default: one text, its model's name kept for the card.
  assert.equal(chosenWriter({} as never).id, "claude");
  assert.equal(chosenWriter({ POST_WRITER: "nothing-we-have" } as never).id, "claude", "an unknown name never stops posts");
  assert.deepEqual(Object.keys(POST_WRITER_MODELS), ["claude"]);
  const plain = await writePost(brief, { think, check: clean, writer: claudeWriter });
  assert.deepEqual(plain, { text: "From Claude.", rationale: "Why now.", model: "claude-sonnet-5-6", writer: "claude", problems: [] });

  // Another model, the way the tweet model works: it reads only the spark, answers in plain text and writes several.
  const seen: string[] = [];
  const small: PostWriter = {
    id: "small",
    canWrite: (b) => b.format !== "steps",
    write: async (b) => (seen.push(b.spark), { texts: ["Too long.", "Good one.", "Also good."], model: "small-1" }),
  };
  const check = (text: string) => (text === "Too long." ? ["It is too long."] : []);
  said.calls.length = 0;
  const other = await writePost(brief, { think, check, writer: small });
  assert.deepEqual([other.text, other.model, other.writer], ["Good one.", "small-1", "small"], "the first text that passes");
  assert.deepEqual([seen, said.calls.length], [["A pricing page nobody understood"], 0], "Claude is not asked");

  // A shape it cannot write, an outage, or nothing that passes: Claude writes the post.
  assert.equal((await writePost({ ...brief, format: "steps" }, { think, check, writer: small })).writer, "claude", "a shape it cannot write");
  const down: PostWriter = { ...small, write: async () => { throw new Error("503"); } };
  assert.equal((await writePost(brief, { think, check, writer: down })).writer, "claude", "an outage");
  const useless: PostWriter = { ...small, write: async () => ({ texts: ["Too long.", ""], model: "small-1" }) };
  assert.equal((await writePost(brief, { think, check, writer: useless })).writer, "claude", "nothing usable");

  // Claude's own failing text gets one rewrite, told what was wrong; what is still wrong comes back to the caller.
  said.calls.length = 0;
  said.text = "Too long.";
  const failing = await writePost(brief, { think, check, writer: claudeWriter });
  assert.equal(said.calls.length, 2, "one rewrite, never a third");
  assert.match(said.calls[1]!.prompt, /Too long\.[\s\S]*It is too long\./);
  assert.deepEqual(failing.problems, ["It is too long."]);

  // Advice earns the same rewrite but never refuses the post.
  said.calls.length = 0;
  said.text = "Fine but wordy.";
  const advised = await writePost(brief, { think, check: clean, advise: () => ["A sentence runs long."], writer: claudeWriter });
  assert.deepEqual([said.calls.length, advised.problems], [2, []]);

  console.log("post writer: a swap, a fallback and one rewrite hold");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
