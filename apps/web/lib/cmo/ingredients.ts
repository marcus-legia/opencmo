/**
 * The ingredient store (owner, 2026-12-23): the ideas a post can teach, on the shelves of the founder's content
 * pillars (SQL `ingredients`). A pillar keeps only its name and promise; what fills it comes from here. Pure.
 */

import type { Documents } from "./jobs/types";

export const INGREDIENT_KINDS = ["question", "mistake", "debate", "tip"] as const;
export type IngredientKind = (typeof INGREDIENT_KINDS)[number];

export type Ingredient = {
  id: string;
  pillar: string;
  line: string;
  kind: IngredientKind;
  quote: string;
  url: string;
  place: string;
  /** Replies, as a multiple of the usual thread of the same search; null when nobody counted. */
  score: number | null;
  origin: "plan" | "scan" | "founder";
  status: "new" | "used" | "shelved" | "removed";
  pinned: boolean;
  used_at: string | null;
  created_at: string;
};
/** One idea as a job saves it. */
export type NewIngredient = Pick<Ingredient, "pillar" | "line" | "kind" | "quote" | "url" | "place" | "score">;

/** Ideas one pillar shows a job. SQL keeps at most twelve found ones; the founder's own come on top. */
const MAX_SHELF = 24;
/** With fewer unused ideas than this, the ones used longest ago fill the shelf: a post still has something to teach. */
const MIN_SHELF = 2;

/** Pinned first, then the most answered, then the newest. */
export const byPick = (a: Ingredient, b: Ingredient): number =>
  Number(b.pinned) - Number(a.pinned) || (b.score ?? -1) - (a.score ?? -1) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);

/** The unused ideas of one pillar, in the order posts take them. */
export const readyOn = (rows: readonly Ingredient[], pillar: string): Ingredient[] => rows.filter((r) => r.pillar === pillar && r.status === "new").sort(byPick);

/** A pillar's name as the store writes it (SQL `ingredient_text`). */
export const shelfName = (name: unknown): string => (typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, 200).trim() : "");

/**
 * The documents with each pillar's lines taken from the store: the one place every job gets them, so the week plan
 * and the writers never read another list. `used` holds the lines posts already took: a plan made on Monday still
 * finds its line on Thursday. A founder with nothing in the store keeps what the document says.
 */
export function stocked(docs: Documents, rows: readonly Ingredient[]): Documents {
  const pillars = docs.post_plan?.pillars;
  if (!Array.isArray(pillars) || !rows.length) return docs;
  return {
    ...docs,
    post_plan: {
      ...docs.post_plan,
      pillars: pillars.map((raw: unknown) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
        const name = shelfName((raw as { name?: unknown }).name);
        const ready = readyOn(rows, name).map((r) => r.line);
        const used = rows.filter((r) => r.pillar === name && r.status === "used").sort((a, b) => (a.used_at ?? "").localeCompare(b.used_at ?? "")).map((r) => r.line);
        const again = used.slice(0, Math.max(0, MIN_SHELF - ready.length));
        return { ...raw, evidence: [...ready, ...again].slice(0, MAX_SHELF), used: used.slice(-MAX_SHELF) };
      }),
    },
  };
}
