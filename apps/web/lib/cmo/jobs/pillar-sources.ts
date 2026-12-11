/**
 * Posts from a content pillar (design `docs/superpowers/specs/2026-12-09-content-pillars-design.md`).
 *
 * Decision 7 says every post rests on something real. Until now that meant a Library conversation or an X News story,
 * and with the Sales scan moving to cold outreach the Library is empty for most founders: a week where X News cannot
 * be read produced no posts at all. A pillar is the third kind of ground, and the only one that is always there.
 *
 * The pillar's `evidence` lines are the material the writer may state as fact — which is what lets a post teach
 * something instead of describing the product. `proof` bounds how they may be phrased.
 *
 * The pick is stored on the draft as `body.pillar` (not `body.sources`: a pillar is not a conversation, and the card's
 * "Based on N conversations" must stay true). `cmo_save_draft` passes any other body key through, so nothing here
 * needs a migration. Pure.
 */

import { PILLAR_PROOFS, type PillarProof } from "../documents";
import { escapeForTag } from "../untrusted";
import type { Documents, ItemRow } from "./types";

/** One pillar as the jobs read it: always a name and at least one evidence line, or it is not kept. */
export type Pillar = {
  id: string;
  name: string;
  promise: string;
  standing: string;
  proof: PillarProof;
  evidence: string[];
  formats: string[];
  product: boolean;
};

/** What a draft stores about the pillar it was written from, so the next post can take other evidence. */
export type PillarPick = { id: string; name: string; evidence: string[] };

/** Evidence lines one post is written from. Two, so a post has something to say and the pillar lasts the week. */
export const EVIDENCE_PER_POST = 2;

/** The line a draft says when it has no Library conversation, no story and no pillar either. */
export const NO_PILLARS =
  "No post written: your Library has no conversations yet and your Post plan has no content pillars. Open Post > Plan to set them up, or ask in the chat for a post on a topic you choose.";

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const lines = (v: unknown, max: number, each: number) =>
  (Array.isArray(v) ? v : []).flatMap((item) => {
    const line = text(item, each);
    return line ? [line] : [];
  }).slice(0, max);

/** A pillar's id: a slug of its name, so it survives an edit to the evidence and nothing has to be migrated. */
export const pillarId = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "pillar";

/** The founder's pillars, from the Post plan document. Anything malformed is left out rather than half-read. */
export function readPillars(docs: Documents | undefined): Pillar[] {
  const raw = docs?.post_plan?.pillars;
  const rows = Array.isArray(raw) ? (raw as unknown[]) : [];
  const out: Pillar[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const body = row as Record<string, unknown>;
    const name = text(body.name, 200);
    const evidence = lines(body.evidence, 6, 300);
    if (!name || !evidence.length) continue;
    const proof = PILLAR_PROOFS.includes(body.proof as PillarProof) ? (body.proof as PillarProof) : "reasoned";
    const id = pillarId(name);
    if (out.some((p) => p.id === id)) continue;
    out.push({
      id,
      name,
      promise: text(body.promise, 200),
      standing: text(body.standing, 600),
      proof,
      evidence,
      formats: lines(body.formats, 6, 60),
      product: body.product === "product",
    });
  }
  return out.slice(0, 8);
}

/** The pillar a draft was written from (`body.pillar`); anything else there reads as none. */
export function storedPillar(body: Record<string, unknown> | null | undefined): PillarPick | null {
  const raw = body?.pillar;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = text(row.id, 60);
  const name = text(row.name, 200);
  if (!id || !name) return null;
  return { id, name, evidence: lines(row.evidence, EVIDENCE_PER_POST, 300) };
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));

/**
 * The pillar this post is written from: the one whose subject shares most words with the idea, and among equals the
 * one the founder's recent posts used longest ago. `recent` is newest first.
 */
export function pickPillar(idea: string, pillars: Pillar[], recent: readonly ItemRow[] = []): { pillar: Pillar; evidence: string[] } | null {
  if (!pillars.length) return null;
  const mine = words(idea);
  // How many posts ago each pillar was used. Never used sorts last, so it is picked first.
  const lastUsed = new Map<string, number>();
  recent.forEach((item, i) => {
    const pick = storedPillar(item.body);
    if (pick && !lastUsed.has(pick.id)) lastUsed.set(pick.id, i);
  });
  const ranked = [...pillars]
    .map((pillar) => ({ pillar, score: [...words(`${pillar.name} ${pillar.promise}`)].filter((w) => mine.has(w)).length }))
    .sort((a, b) => b.score - a.score || (lastUsed.get(b.pillar.id) ?? Infinity) - (lastUsed.get(a.pillar.id) ?? Infinity));
  const pillar = ranked[0]!.pillar;
  return { pillar, evidence: freshEvidence(pillar, recent) };
}

/**
 * The pillar's evidence this post should take: what the founder's recent posts from this pillar have not used yet, so
 * two posts from one pillar are two different posts. Once every line has been used they come round again.
 */
export function freshEvidence(pillar: Pillar, recent: readonly ItemRow[] = []): string[] {
  const used = new Set(
    recent.flatMap((item) => {
      const pick = storedPillar(item.body);
      return pick?.id === pillar.id ? pick.evidence : [];
    }),
  );
  const unused = pillar.evidence.filter((line) => !used.has(line));
  return (unused.length ? unused : pillar.evidence).slice(0, EVIDENCE_PER_POST);
}

/** How the writer may phrase this pillar's evidence, from its proof level. */
const PROOF_RULE: Record<PillarProof, string> = {
  measured: "The founder measured these: you may give their numbers as the founder's own.",
  observed: "The founder has seen these but not measured them: write them as what they see, with no number presented as measured.",
  reasoned: "These are the founder's reasoning, not a result they measured: argue them, and claim no outcome or number.",
};

/** The pillar a post is written from, for the writer. */
export function pillarBlock(pillar: Pillar, evidence: string[]): string {
  const parts = [
    `<pillar proof="${pillar.proof}" product="${pillar.product ? "true" : "false"}">`,
    `Subject: ${escapeForTag(pillar.name)}`,
    pillar.promise ? `What the reader gets: ${escapeForTag(pillar.promise)}` : "",
    pillar.standing ? `Why the founder can say it: ${escapeForTag(pillar.standing)}` : "",
    "Evidence for this post:",
    ...evidence.map((line) => `- ${escapeForTag(line)}`),
    `How you may state it: ${PROOF_RULE[pillar.proof]}`,
    pillar.formats.length ? `Hook shapes that fit: ${escapeForTag(pillar.formats.join(", "))}` : "",
    "</pillar>",
  ];
  return parts.filter(Boolean).join("\n");
}
