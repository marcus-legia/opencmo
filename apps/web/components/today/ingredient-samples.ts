import type { Ingredient } from "@/lib/cmo/ingredients";

/** The Library on sample data (`?sample=1`): a cleaning company's three shelves. */
export const SAMPLE_PILLARS = ["The order you clean in", "What not to mix", "Keeping it clean between visits"];

const row = (id: number, pillar: number, more: Partial<Ingredient> & Pick<Ingredient, "line">): Ingredient => ({
  id: `sample-${id}`,
  pillar: SAMPLE_PILLARS[pillar]!,
  kind: "tip",
  quote: "",
  url: "",
  place: "",
  score: null,
  origin: "scan",
  status: "new",
  pinned: false,
  used_at: null,
  created_at: "2026-12-20T14:00:00Z",
  ...more,
});

export const SAMPLE_INGREDIENTS: Ingredient[] = [
  row(1, 0, { line: "Clean the shower before the mirror. The steam fogs it up again.", kind: "mistake", quote: "Do the shower before the mirror, the steam fogs it up again", url: "https://www.reddit.com/r/CleaningTips/", place: "r/CleaningTips", score: 3.2, pinned: true }),
  row(2, 0, { line: "Dust before you vacuum, or you vacuum twice.", kind: "mistake", quote: "I dust last and then have to vacuum the floor twice", url: "https://www.reddit.com/r/CleaningTips/", place: "r/CleaningTips", score: 1.4 }),
  row(3, 0, { line: "Start upstairs and work down. The dirt falls with you.", origin: "founder" }),
  row(4, 1, { line: "Bleach and vinegar together make a toxic gas.", quote: "bleach and vinegar together makes a toxic gas", url: "https://www.youtube.com/", place: "YouTube", score: 2.1 }),
  row(5, 1, { line: "Is it safe to mix dish soap and bleach?", kind: "question", quote: "is dish soap and bleach safe or not, I keep reading both", url: "https://www.reddit.com/r/NoStupidQuestions/", place: "r/NoStupidQuestions" }),
];
