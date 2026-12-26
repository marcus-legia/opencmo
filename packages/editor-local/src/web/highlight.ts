/** Just enough colour for the code Claude writes: strings, words, numbers, tags and notes. */

export type Piece = { text: string; kind: "plain" | "word" | "string" | "number" | "tag" | "note" };

const PATTERN = new RegExp(
  [
    "(?<note>//[^\\n]*|/\\*[\\s\\S]*?\\*/)",
    "(?<string>\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'|`(?:\\\\.|[^`\\\\])*`)",
    "(?<tag></?[A-Za-z][\\w.]*|/>|(?<=[\\w\"'}])>(?=\\s*(?:[<{\\n]|$)))",
    "(?<word>\\b(?:const|let|return|function|if|else|for|of|in|new|true|false|null|undefined|typeof|while|break|continue)\\b|=>)",
    "(?<number>\\b\\d+(?:\\.\\d+)?\\b)",
  ].join("|"),
  "g",
);

export function highlight(code: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const match of code.matchAll(PATTERN)) {
    if (match.index > at) out.push({ text: code.slice(at, match.index), kind: "plain" });
    const [kind] = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined) ?? ["plain"];
    out.push({ text: match[0], kind: kind as Piece["kind"] });
    at = match.index + match[0].length;
  }
  if (at < code.length) out.push({ text: code.slice(at), kind: "plain" });
  return out;
}

/** The part of `next` that is new: what comes before and after it was there already. */
export function changedPart(before: string, next: string): { from: number; to: number } {
  let from = 0;
  while (from < before.length && from < next.length && before[from] === next[from]) from++;
  let tail = 0;
  while (tail < before.length - from && tail < next.length - from && before[before.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  // Whole lines: half a word changing on its own is hard to follow.
  from = next.lastIndexOf("\n", from - 1) + 1;
  const end = next.indexOf("\n", next.length - tail);
  return { from, to: Math.max(from, end < 0 ? next.length : end) };
}
