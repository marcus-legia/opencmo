/**
 * The week a founder with content pillars actually gets (`w2-pillar`), which no other case covered: a planned slot,
 * no Library conversation, and no X News story — the state production has been in since the news snapshot stopped
 * storing anything. The draft then rests on a pillar and the first line is chosen afterwards from the formulas.
 *
 * It exists because a change to that path could only be read by spending a founder's ten daily runs and waiting a
 * day for the next slot (owner, 2026-12-14). With `--fixtures` pointed at real documents this reads the same path
 * in one command:
 *
 *   npm run cmo:eval -- --provider anthropic --yes --job w2-pillar --fixtures <file>
 */

import type { CaseResult } from "@/lib/eval/compare";

import { checkRules } from "../../context";
import { cascade } from "../../judge";
import { memoryStore } from "../../memory-store";
import { pillarIdeas } from "../../plan-week";
import { isoDay, type ItemRow } from "../../types";
import { checkPost } from "../../check-post";
import { readPillars } from "../../pillar-sources";
import { stockPatterns } from "../style";
import { registerCases, type EvalCase } from "../types";

const BUDGET_MS = 300_000;

/** The slot as `cmo_plan_week` writes it for a pillar day: its targets, and the news mark the planner gives it. */
function slot(idea: string): ItemRow {
  return {
    id: "eval-pillar",
    run_id: null,
    department: "post",
    platform: "x",
    day: isoDay(),
    idea,
    reason: "From your pillar.",
    status: "planned",
    priority: "medium",
    body: { targets: ["x"], slot: 0, news: "required" },
    final_text: null,
    external_url: null,
    decided_at: null,
    published_at: null,
    created_at: new Date().toISOString(),
  } as ItemRow;
}

const w2Pillar: EvalCase = {
  job: "w2-pillar",
  async run(fixture, env) {
    // A product with no pillars has no pillar week to grade, so this skips rather than fails. None of the built-in
    // fixtures has pillars on purpose: giving one of them a pillar sends `w2-threads` and `w2-linkedin` down the
    // pillar path too, where they expect a Library post, and one fixture would be deciding three other jobs.
    // CI covers the pillar path in `jobs.check.ts`; this case is here to read real output on real documents.
    const pillars = readPillars(fixture.docs);
    if (!pillars.length) return [];
    // The idea the planner would write for this slot, so the draft starts where a real slot starts. Each epoch
    // takes the next one, so `--epochs 3` reads three different pillars instead of the same one three times.
    const ideas = pillarIdeas(fixture.docs);
    const idea = ideas.length ? ideas[env.epoch % ideas.length]!.idea : pillars[0]!.name;
    const mem = memoryStore(fixture.docs, []);
    const row = slot(idea);
    mem.items.push(row);
    const run = mem.enqueue("post_draft", { source: "schedule", item_id: row.id });
    await env.drain(mem.store, { runId: run.id, budgetMs: BUDGET_MS });

    const item = mem.items.find((i) => i.id === row.id);
    if (item?.body.gen) env.recordGen("w2-pillar", item.body.gen);
    const texts = item ? [String(item.body.text ?? ""), ...((item.body.alternates as string[] | undefined) ?? [])] : [];
    const rules = checkRules(fixture.docs);
    const took = item?.body.pillar as { name?: string; evidence?: string[] } | undefined;
    env.log(`idea: ${idea}`);
    env.log(`pillar: ${took?.name ?? "(none — the post did not rest on one)"}`);
    const hook = (item?.body.hook as { formula?: string } | undefined)?.formula;
    env.log(`hook formula: ${hook ?? "(the writer's own first line, no formula beat it)"}`);
    for (const step of run.steps) env.log(`  · ${step.tool}: ${step.label}`);

    const results: CaseResult[] = [
      { id: `w2-pillar:${fixture.name}:run`, epoch: env.epoch, pass: run.status === "done", decided_by: "code", ...(run.error ? { notes: [run.error] } : {}) },
      // With no story and no conversation the pillar is the only ground left: a post written from anything else
      // here is the bug of 2026-12-13, where a stale Library took the week.
      {
        id: `w2-pillar:${fixture.name}:ground`,
        epoch: env.epoch,
        pass: Boolean(took?.name),
        decided_by: "code",
        ...(took?.name ? {} : { notes: ["the draft rested on no pillar"] }),
      },
      // A post must not cite a conversation here: there are none, so a source means it invented one.
      {
        id: `w2-pillar:${fixture.name}:no-sources`,
        epoch: env.epoch,
        pass: !((item?.body.sources as unknown[] | undefined)?.length),
        decided_by: "code",
      },
    ];
    // Graded over the versions the run actually wrote, not a fixed three: the fake provider makes one here, and
    // the count is already guarded by `w2`. What this case is for is the ground the post rests on and its first line.
    results.push({
      id: `w2-pillar:${fixture.name}:wrote`,
      epoch: env.epoch,
      pass: texts.some((t) => t.trim()),
      decided_by: "code",
      ...(texts.length === 3 ? {} : { notes: [`${texts.length} version(s)`] }),
    });
    for (let index = 0; index < texts.length; index++) {
      const text = texts[index] ?? "";
      env.log(`[${index + 1}] ${text}`);
      const issues = text ? checkPost(text, rules) : ["no draft"];
      results.push(await cascade(`w2-pillar:${fixture.name}:${index}`, env.epoch, issues, env.judge, { job: `An X post for the founder from their pillar: ${idea}`, docs: fixture.docs, output: text }));
      const patterns = text ? stockPatterns(text) : [];
      results.push({ id: `w2-pillar:${fixture.name}:style-${index}`, epoch: env.epoch, pass: Boolean(text) && patterns.length === 0, decided_by: "code", ...(patterns.length ? { notes: patterns } : text ? {} : { notes: ["no draft"] }) });
    }
    return results;
  },
};

registerCases([w2Pillar]);
