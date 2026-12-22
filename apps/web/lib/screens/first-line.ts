/**
 * Picking another first line on a post card (owner, 2026-12-22). The versions of a card are one post with different
 * first lines, and the post on the card is its own editor: a founder who fixed the body and then tries another opening
 * must keep their fix. Pure, so the card and its check read the same rule.
 */
const split = (text: string): { first: string; rest: string } => {
  const lines = text.replace(/^\s*\n/, "").trimStart().split("\n");
  return { first: (lines[0] ?? "").trim(), rest: lines.slice(1).join("\n") };
};

export const firstLineOf = (text: string): string => split(text).first;

/** True when the versions differ in their first line only. Cards from before 2026-12-22 hold three different posts. */
export function sameBody(versions: readonly string[]): boolean {
  const rests = versions.map((v) => split(v).rest.trim());
  return rests.every((rest) => rest === rests[0]);
}

/** The draft with the picked version's first line; the whole version when its body is another one, or nothing is left. */
export function swapFirstLine(draft: string, from: string, to: string): string {
  if (!draft.trim() || !sameBody([from, to])) return to;
  const { rest } = split(draft);
  return rest.trim() ? `${split(to).first}\n${rest}` : to;
}
