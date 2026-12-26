/**
 * The arithmetic of cuts. Everything is counted in whole frames at 30 a second, for picture and sound alike, so a
 * hundred cuts in a row never drift apart.
 */

export const FPS = 30;

/** Seconds of the original video. */
export type Range = { start: number; end: number };
/** Frames, `to` not included. */
export type Span = { from: number; to: number };
export type Word = { text: string; start: number; end: number };
export type TimedWord = { text: string; from: number; to: number };

export const toFrame = (seconds: number) => Math.round(seconds * FPS);
export const toSeconds = (frame: number) => Math.round((frame / FPS) * 1000) / 1000;

/** Sorted, inside the video, overlaps joined. */
export function tidy(ranges: Range[], seconds: number): Range[] {
  const out: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, Math.min(range.start, seconds));
    const end = Math.max(0, Math.min(range.end, seconds));
    if (toFrame(end) <= toFrame(start)) continue;
    const last = out.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

/** What is left of the original after `cuts`. */
export function keptSpans(seconds: number, cuts: Range[]): Span[] {
  const total = Math.max(1, Math.floor(seconds * FPS + 1e-6));
  const out: Span[] = [];
  let at = 0;
  for (const cut of tidy(cuts, seconds)) {
    const from = Math.min(total, toFrame(cut.start));
    if (from > at) out.push({ from: at, to: from });
    at = Math.max(at, Math.min(total, toFrame(cut.end)));
  }
  if (at < total) out.push({ from: at, to: total });
  return out;
}

export const lengthOf = (spans: Span[]) => spans.reduce((sum, span) => sum + span.to - span.from, 0);

/** Where a frame of the original lands in the edit. One that was cut lands where the cut is. */
export function toEdited(spans: Span[], source: number): number {
  let before = 0;
  for (const span of spans) {
    if (source < span.from) return before;
    if (source < span.to) return before + source - span.from;
    before += span.to - span.from;
  }
  return before;
}

export function toSource(spans: Span[], edited: number): number {
  let before = 0;
  for (const span of spans) {
    const length = span.to - span.from;
    if (edited < before + length) return span.from + edited - before;
    before += length;
  }
  return spans.at(-1)?.to ?? 0;
}

/** Words that are still heard, at their time in the edit. */
export function editedWords(words: Word[], spans: Span[]): TimedWord[] {
  return words.flatMap((word) => {
    const middle = Math.floor(((word.start + word.end) / 2) * FPS);
    const span = spans.find((item) => middle >= item.from && middle < item.to);
    if (!span) return [];
    const from = toEdited(spans, Math.max(span.from, toFrame(word.start)));
    return [{ text: word.text, from, to: Math.max(from + 1, toEdited(spans, Math.min(span.to - 1, toFrame(word.end)))) }];
  });
}
