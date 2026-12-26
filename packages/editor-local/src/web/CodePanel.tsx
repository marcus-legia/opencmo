/** The code of one effect. While Claude's change is being typed out, only what is new appears letter by letter. */

import { useEffect, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";

import { highlight, type Piece } from "./highlight.ts";

const COLORS: Record<Piece["kind"], string> = {
  plain: "text-(--code-plain)", word: "text-(--code-word)", string: "text-(--code-string)", number: "text-(--code-number)", tag: "text-(--code-tag)", note: "text-(--code-note) italic",
};

/** `typed` hides what has not been typed yet: everything between `at` and `to`. Null shows all of it. */
export function CodePanel({ code, typed }: { code: string; typed: { at: number; to: number } | null }) {
  const caret = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => {
    const out: { text: string; kind: Piece["kind"]; from: number }[][] = [[]];
    let from = 0;
    for (const { text, kind } of highlight(code)) {
      text.split("\n").forEach((part, index) => {
        if (index) (out.push([]), from++);
        if (part) out.at(-1)!.push({ text: part, kind, from });
        from += part.length;
      });
    }
    return out;
  }, [code]);

  // Follows the caret without moving the page around the panel.
  useEffect(() => {
    const [panel, mark] = [box.current, caret.current];
    if (panel && mark) panel.scrollTop = Math.max(0, mark.offsetTop - panel.clientHeight * 0.7);
  });
  useEffect(() => {
    if (!typed && box.current) box.current.scrollTop = 0;
    // Only when another effect is shown, not at the end of typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const at = typed?.at ?? Infinity;
  const to = typed?.to ?? 0;
  const cursor = <span ref={caret} className="ml-px inline-block h-[1.15em] w-[2px] translate-y-[0.2em] animate-[caret_1s_steps(1)_infinite] bg-primary" />;
  let start = 0;
  let number = 0;
  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-auto py-4 font-mono text-[12.5px] leading-[1.7]" tabIndex={0} aria-label="Code of this effect">
      {lines.map((line, index) => {
        const first = start;
        const end = (start = line.reduce((sum, piece) => sum + piece.text.length, first) + 1) - 1;
        // Lines still to come take no room, so the code grows as it is written.
        if (first > at && end <= to && first < to) return null;
        number++;
        return (
          <div key={index} className="flex pr-5">
            <span className="w-12 shrink-0 pr-4 text-right text-(--code-note) opacity-60 select-none">{number}</span>
            <span className="min-w-0 break-words whitespace-pre-wrap">
              {line.map((piece) => {
                const cut = piece.from + piece.text.length <= at || piece.from >= to ? piece.text : piece.text.slice(0, Math.max(0, at - piece.from));
                return cut ? <span key={piece.from} className={cn(COLORS[piece.kind])}>{cut}</span> : null;
              })}
              {at >= first && at <= end ? cursor : null}
              {"\u200b"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
