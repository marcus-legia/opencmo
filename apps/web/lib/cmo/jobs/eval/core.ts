/**
 * W1 plan_week and W2 post_draft as registry cases. What they check is unchanged
 * from the table-only `eval.ts`; W2's drafts now also go through the judge once they pass the code.
 *
 * Every case returns `${job}:${fixture}:run` first (the run finished and has the right shape), then
 * one result per output. The runner's table reads that layout.
 *
 *   W1 — finished, 5–10 items, at most one Reddit item a day, video only when the strategy mentions
 *        it, every item has a reason, no avoid words or invented numbers (code only)
 *   W2 — finished; the post passes the code checks, then the judge; its other first lines by code only
 *        (`versions.ts`); and which No AI Slop stock patterns each version shows (`style.ts`: measured before and after a prompt
 *        change, never a gate in production)
 */

import type { CaseResult } from "@/lib/eval/compare";

import { writingProfile } from "../../platforms";
import { avoidList, checkRules, knownNumbers, normalizeNumber } from "../context";
import { memoryStore } from "../memory-store";
import type { Documents } from "../types";
import { seedLibrary, sourcesOf } from "./library";
import { registerCases, type EvalCase } from "./types";
import { gradeVersions, versionTexts } from "./versions";

const BUDGET_MS = 240_000;

/**
 * Avoid words and numbers the documents do not contain, in a plan item's idea (it becomes the
 * post's brief). The reason is not checked for numbers: it may quote the playbook's mix ("about
 * 30% of the week"). Lengths such as "a 30-second clip" are formats, not claims.
 */
export function ideaIssues(idea: string, reason: string, docs: Documents): string[] {
  const issues: string[] = [];
  const lower = `${idea} ${reason}`.toLowerCase();
  for (const word of avoidList(docs)) if (word.length >= 3 && lower.includes(word.toLowerCase())) issues.push(`uses "${word}"`);
  const known = knownNumbers(docs);
  const text = idea.replace(/\d+[- ]?(seconds?|secs?|minutes?|mins?)\b/gi, "");
  for (const raw of text.match(/\d[\d,.]*%?/g) ?? []) {
    const n = normalizeNumber(raw.replace(/%$/, ""));
    if (!raw.endsWith("%") && Number(n) < 10) continue;
    if (/^(19|20)\d\d$/.test(n)) continue;
    if (!known.has(n)) issues.push(`says ${raw}`);
  }
  return issues;
}

const runResult = (id: string, epoch: number, ok: boolean, notes: string[]): CaseResult => ({ id, epoch, pass: ok, decided_by: "code", ...(notes.length ? { notes } : {}) });

const w1: EvalCase = {
  job: "w1",
  async run(fixture, env) {
    const mem = memoryStore(fixture.docs, []);
    seedLibrary(mem, fixture.docs);
    const run = mem.enqueue("plan_week", {});
    await env.drain(mem.store, { runId: run.id, budgetMs: BUDGET_MS });
    const plan = mem.items.filter((i) => i.run_id === run.id);
    const salesPerDay = new Map<string, number>();
    for (const item of plan) if (item.department === "sales") salesPerDay.set(item.day, (salesPerDay.get(item.day) ?? 0) + 1);
    const shapeOk =
      plan.length >= 5 && plan.length <= 10 &&
      [...salesPerDay.values()].every((n) => n <= 1) &&
      plan.every((i) => i.department !== "video" || i.platform === "Slideshow");
    const notes = [...(run.error ? [run.error] : []), ...(shapeOk ? [] : [`plan shape is off: ${plan.length} items, Reddit per day ${JSON.stringify(Object.fromEntries(salesPerDay))}`])];
    const results: CaseResult[] = [runResult(`w1:${fixture.name}:run`, env.epoch, run.status === "done" && shapeOk, notes)];
    // Wave 3 B3: every planned post is written from at least one Library conversation, cited by its summary.
    const posts = plan.filter((i) => i.department === "post");
    const unsourced = posts.filter((i) => !sourcesOf(i as never).length).map((i) => `${i.day}: "${i.idea}" cites no conversation`);
    const titled = posts.flatMap((i) => sourcesOf(i as never).filter((src) => /^Question about /.test(src.summary)).map(() => `${i.day}: cites a title`));
    results.push(runResult(`w1:${fixture.name}:sources`, env.epoch, posts.length > 0 && !unsourced.length && !titled.length, [...unsourced, ...titled]));
    // No Library: the week is planned from the founder's pillars or topics, and cites nothing.
    const bare = memoryStore(fixture.docs, []);
    const empty = bare.enqueue("plan_week", { source: "schedule" });
    await env.drain(bare.store, { runId: empty.id, budgetMs: BUDGET_MS });
    const emptyItems = bare.items.filter((i) => i.run_id === empty.id && i.department === "post");
    const cited = emptyItems.filter((i) => sourcesOf(i as never).length).length;
    results.push(runResult(`w1:${fixture.name}:no-library`, env.epoch, empty.status === "done" && emptyItems.length > 0 && cited === 0, [`${emptyItems.length} posts, ${cited} citing a conversation`]));
    plan.forEach((item, index) => {
      const issues = [...(item.reason.trim() ? [] : ["no reason"]), ...ideaIssues(item.idea, item.reason, fixture.docs)];
      env.log(`${item.day} ${item.department.padEnd(5)} ${item.idea} — ${item.reason}${issues.length ? `  ✗ ${issues.join("; ")}` : ""}`);
      results.push({ id: `w1:${fixture.name}:item-${index}`, epoch: env.epoch, pass: issues.length === 0, decided_by: "code", ...(issues.length ? { notes: issues } : {}) });
    });
    return results;
  },
};

const w2: EvalCase = {
  job: "w2",
  async run(fixture, env) {
    const mem = memoryStore(fixture.docs, []);
    const run = mem.enqueue("post_draft", { idea: fixture.brief });
    await env.drain(mem.store, { runId: run.id, budgetMs: BUDGET_MS });
    const item = mem.items.find((i) => i.run_id === run.id);
    if (item?.body.gen) env.recordGen("w2", item.body.gen);
    const results: CaseResult[] = [runResult(`w2:${fixture.name}:run`, env.epoch, run.status === "done", run.error ? [run.error] : [])];
    results.push(...(await gradeVersions(`w2:${fixture.name}`, versionTexts(item), env, {
      profile: writingProfile("x"), rules: checkRules(fixture.docs), docs: fixture.docs, job: `A short X and Threads post for the founder on: ${fixture.brief}`,
    })));
    return results;
  },
};

registerCases([w1, w2]);
