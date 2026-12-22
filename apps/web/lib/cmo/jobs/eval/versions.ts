/**
 * Grading one post and its other first lines (owner, 2026-12-22: one draft, five first lines). The versions share
 * every line but the first, so the judge reads the first version only; the others are checked by code. A run with a
 * real model must bring first lines to choose from; the fake provider writes none.
 */

import type { CaseResult } from "@/lib/eval/compare";

import type { PlatformProfile } from "../../platforms";
import { checkPostFor } from "../../writer/checks";
import type { CheckRules } from "../check-post";
import { cascade } from "../judge";
import { fakeAllowed } from "../llm";
import type { Documents, ItemRow } from "../types";
import { stockPatterns } from "./style";
import type { EvalEnv } from "./types";

export function versionTexts(item: ItemRow | undefined): string[] {
  if (!item || item.status !== "in_review") return [];
  return [String(item.body.text ?? ""), ...((item.body.alternates as string[] | undefined) ?? [])];
}

export async function gradeVersions(id: string, texts: readonly string[], env: EvalEnv, on: { profile: PlatformProfile; rules: CheckRules; docs: Documents; job: string }): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  // At least one, so a run that drafted nothing fails here too.
  for (let index = 0; index < Math.max(1, texts.length); index++) {
    const text = texts[index] ?? "";
    env.log(`[${index + 1}] ${index ? text.split("\n")[0] : text}`);
    const issues = text ? checkPostFor(text, on.profile, on.rules) : ["no draft"];
    results.push(
      index === 0
        ? await cascade(`${id}:0`, env.epoch, issues, env.judge, { job: on.job, docs: on.docs, output: text })
        : { id: `${id}:${index}`, epoch: env.epoch, pass: issues.length === 0, decided_by: "code", ...(issues.length ? { notes: issues } : {}) },
    );
    const patterns = text ? stockPatterns(text) : [];
    results.push({ id: `${id}:style-${index}`, epoch: env.epoch, pass: Boolean(text) && patterns.length === 0, decided_by: "code", ...(patterns.length ? { notes: patterns } : text ? {} : { notes: ["no draft"] }) });
  }
  const enough = fakeAllowed() || texts.length >= 3;
  results.push({ id: `${id}:first-lines`, epoch: env.epoch, pass: enough, decided_by: "code", ...(enough ? {} : { notes: [`${texts.length} first line(s) to choose from`] }) });
  return results;
}
