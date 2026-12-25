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
import { grounded, sharesSubject } from "../grounded";
import { vagueHook } from "../writer/hooks";
import { escapeAttribute, escapeForTag } from "../untrusted";
import type { Documents, ItemRow } from "./types";

/** One pillar as the jobs read it: always a name and at least one evidence line, or it is not kept. */
export type Pillar = {
  id: string;
  name: string;
  promise: string;
  standing: string;
  proof: PillarProof;
  evidence: string[];
  /** Lines posts already took (`ingredients.ts` `stocked`): never offered, but a post planned from one still finds its pillar. */
  used?: string[];
  formats: string[];
  product: boolean;
};

/** What a draft stores about the pillar it was written from, so the next post can take other evidence. */
export type PillarPick = { id: string; name: string; evidence: string[] };

/** Evidence lines one post is written from. Two, so a post has something to say and the pillar lasts the week. */
export const EVIDENCE_PER_POST = 2;

/** The line a draft says when it has no Library conversation, no story and no pillar either. */
export const NO_PILLARS =
  "No post written: you have not picked what your posts are about yet. Open What to write to choose your topics, or ask in the chat for a post on a topic you choose.";

/** A pillar's lines as a job reads them: a full shelf of the store. */
const MAX_LINES = 24;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const lines = (v: unknown, max: number, each: number) =>
  (Array.isArray(v) ? v : []).flatMap((item) => {
    const line = text(item, each);
    return line ? [line] : [];
  }).slice(0, max);

/** A pillar's id: a slug of its name, so it survives an edit to the evidence and nothing has to be migrated. */
export const pillarId = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "pillar";

/**
 * The founder's pillars, from the Post plan document. Anything malformed is left out rather than half-read, and so is
 * a pillar with nothing to teach, unless `empty` asks for it: the Sunday refresh fills those.
 */
export function readPillars(docs: Documents | undefined, { empty = false }: { empty?: boolean } = {}): Pillar[] {
  const raw = docs?.post_plan?.pillars;
  const rows = Array.isArray(raw) ? (raw as unknown[]) : [];
  const out: Pillar[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const body = row as Record<string, unknown>;
    const name = text(body.name, 200);
    const evidence = lines(body.evidence, MAX_LINES, 300);
    const used = lines(body.used, MAX_LINES, 300);
    if (!name || (!evidence.length && !empty)) continue;
    const proof = PILLAR_PROOFS.includes(body.proof as PillarProof) ? (body.proof as PillarProof) : "reasoned";
    // A name with no a-z in it (another script, or only punctuation) slugs to "pillar", and so does the next one:
    // dropping the duplicate would leave a founder writing in their own language with one pillar out of five.
    const base = pillarId(name);
    let id = base;
    for (let n = 2; out.some((p) => p.id === id); n += 1) id = `${base}-${n}`;
    out.push({
      id,
      name,
      promise: text(body.promise, 200),
      standing: text(body.standing, 600),
      proof,
      evidence,
      ...(used.length ? { used } : {}),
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
 * Two evidence lines that say the same thing in different words. Vocabulary overlap, not an exact match, because the
 * pillar generator writes paraphrases across pillars: "Buyers who would pay are often talking about their problem,
 * not about your product" and "Buyers talk about their problem, not your product" came back in one document
 * (2026-12-12), and two posts from them would be the same post.
 *
 * Measured against the shorter line, so a long line does not hide a short one inside it. 0.7 catches the paraphrase
 * above (0.86) and leaves two real lines on one subject alone ("A reply fits when you can help in public" against
 * "A DM fits when the person asked for one" is 0.5). Below four long words there is nothing to measure, so those
 * lines must match word for word: "Six is worth saying" and "Seven is worth saying" share both their long words.
 */
export function tooAlike(a: string, b: string): boolean {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const mine = words(a);
  const theirs = words(b);
  const smaller = Math.min(mine.size, theirs.size);
  // Too few long words to judge by vocabulary: two short lines sharing their only two words are not the same line.
  if (smaller < 4) return plain(a) === plain(b);
  const shared = [...mine].filter((w) => theirs.has(w)).length;
  return shared / smaller >= 0.7;
}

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
    .map((pillar) => ({ pillar, score: [...words(`${pillar.name} ${pillar.promise}`)].filter((w) => mine.has(w)).length, planned: [...pillar.evidence, ...(pillar.used ?? [])].some((line) => grounded(idea, line)) }))
    // A pillar that holds the very line the idea was planned from beats one that only shares words with it.
    .sort((a, b) => Number(b.planned) - Number(a.planned) || b.score - a.score || (lastUsed.get(b.pillar.id) ?? Infinity) - (lastUsed.get(a.pillar.id) ?? Infinity));
  const pillar = ranked[0]!.pillar;
  // The line the idea was planned from comes first: a post about the shower is not written from the line about dust.
  const planned = [...pillar.evidence, ...(pillar.used ?? [])].filter((line) => grounded(idea, line)).slice(0, 1);
  return { pillar, evidence: [...new Set([...planned, ...freshEvidence(pillar, recent)])].slice(0, EVIDENCE_PER_POST) };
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
  // The most concrete line first. A hook can only be as specific as the material it is built from: the four drafts
  // of 2026-12-12 that read as "scroll past" were all written from lines with no number, name or moment in them.
  // Stable within each group, so the pillar's own order still decides between two equally concrete lines.
  const byDetail = (lines: string[]) => [...lines.filter((l) => !vagueHook(l)), ...lines.filter((l) => vagueHook(l))];
  return byDetail(unused.length ? unused : pillar.evidence).slice(0, EVIDENCE_PER_POST);
}

/** How the writer may phrase this pillar's evidence, from its proof level. */
const PROOF_RULE: Record<PillarProof, string> = {
  measured: "The founder measured these: you may give their numbers as the founder's own.",
  observed: "The founder has seen these but not measured them: write them as what they see, with no number presented as measured.",
  reasoned: "These are the founder's reasoning, not a result they measured: argue them, and claim no outcome or number.",
};

/**
 * Every pillar for the planner, "" with none: its subject, what the reader gets, why the founder may say it, how far its
 * lines may be claimed, and the lines. `lines: false` leaves the lines out, for a week whose posts already carry one
 * each: the others would only tempt the angle away from its own.
 */
export const pillarsBlock = (pillars: readonly Pillar[], { lines: withLines = true }: { lines?: boolean } = {}): string =>
  pillars.length
    ? `<pillars>\n${pillars
        .map((p) =>
          [
            `<pillar name="${escapeAttribute(p.name)}" proof="${p.proof}" product="${p.product ? "true" : "false"}">`,
            p.promise ? `What the reader gets: ${escapeForTag(p.promise)}` : "",
            p.standing ? `Why the founder can say it: ${escapeForTag(p.standing)}` : "",
            `How it may be stated: ${PROOF_RULE[p.proof]}`,
            ...(withLines ? p.evidence.map((line) => `- ${escapeForTag(line)}`) : []),
            "</pillar>",
          ].filter(Boolean).join("\n"),
        )
        .join("\n")}\n</pillars>`
    : "";

/** "We measured…", "our data shows…": a result of the founder's own. */
const OWN_RESULT = /\b(?:(?:we|i)(?:['’]ve| have)? (?:measured|tested|tracked)|our (?:own )?(?:data|numbers|tests?|results) (?:shows?|says?|proves?))\b/i;

/**
 * The finished post held against the pillar it was written from: it says something of its lines, and claims no result of
 * the founder's own that the pillar does not give. Advice for the one rewrite, never a reason to lose the post: shared
 * words prove a post left its pillar better than they prove it stayed, and a plain rewording may share few.
 * `theirBrief`: the founder wrote the brief, so a result in it is theirs to claim.
 */
export function pillarAdvice(text: string, picked: { pillar: Pillar; evidence: readonly string[] } | null, theirBrief = false): string[] {
  if (!picked) return [];
  const { pillar, evidence } = picked;
  const claim = pillar.proof === "measured" || theirBrief ? null : OWN_RESULT.exec(text);
  return [
    ...(evidence.length && !evidence.some((line) => sharesSubject(text, line))
      ? [`It does not teach what its topic "${pillar.name}" gives it. Build the post on this: ${evidence.map((line) => `"${line}"`).join(" or ")}`]
      : []),
    ...(claim ? [`It says "${claim[0]}", and the founder has not measured this. Make the point without claiming a result.`] : []),
  ];
}

/** Said once, under the evidence: the proof level decides the claim and must never become a line in the post. */
const NO_HEDGE =
  "This is how to phrase the claim, not something to tell the reader. Never write a line about how sure you are (\"this is my reasoning\", \"I haven't measured this\"): it tells them to discount everything above it.";

/** The pillar a post is written from, for the writer. */
export function pillarBlock(pillar: Pillar, evidence: string[]): string {
  const parts = [
    `<pillar proof="${pillar.proof}" product="${pillar.product ? "true" : "false"}">`,
    `Subject: ${escapeForTag(pillar.name)}`,
    pillar.promise ? `What the reader gets: ${escapeForTag(pillar.promise)}` : "",
    pillar.standing ? `Why the founder can say it: ${escapeForTag(pillar.standing)}` : "",
    "Evidence for this post, most specific first:",
    ...evidence.map((line) => `- ${escapeForTag(line)}`),
    `How you may state it: ${PROOF_RULE[pillar.proof]} ${NO_HEDGE}`,
    pillar.formats.length ? `Hook shapes that fit: ${escapeForTag(pillar.formats.join(", "))}` : "",
    "</pillar>",
  ];
  return parts.filter(Boolean).join("\n");
}
