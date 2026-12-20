import { parseIdea } from "@/lib/cmo/idea";
import { cn } from "@/lib/utils";

const BULB = "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z";
const CHECK = "M20 6 9 17l-5-5";

/**
 * A reply idea as the founder reads it (owner, 2026-11-23): the IDEA in bold amber, the SOLUTION in bold green, and
 * under each, in italics, the words they could say. Both keywords always show.
 */
export function IdeaDraft({ draft, compact = false }: { draft: string; compact?: boolean }) {
  const parts = parseIdea(draft);
  if (!parts.length) return null;
  return (
    <div className={cn("flex flex-col gap-[9px] rounded-[14px] border border-[var(--sec-idea-line)] bg-[var(--sec-idea-wash)]", compact ? "px-3.5 py-3" : "px-4 py-3.5")} data-testid="idea-draft">
      {parts.map((part, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-start gap-2.5">
            <span className={cn("mt-px inline-flex h-[22px] flex-none items-center gap-[5px] rounded-full px-[9px] text-[10.5px] font-[750] tracking-[0.09em] text-white uppercase dark:text-[var(--top)] [&_svg]:size-3 [&_svg]:[stroke-width:2.4] [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]", part.kind === "idea" ? "bg-[var(--sec-idea)]" : "bg-[var(--sec-sol)]")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={part.kind === "idea" ? BULB : CHECK} />
              </svg>
              {part.kind === "idea" ? "Idea" : "Solution"}
            </span>
            {part.text ? (
              <span className={cn("min-w-0 flex-[1_1_200px] text-[15px] leading-[1.45] font-bold", part.kind === "idea" ? "text-[var(--sec-idea-ink)]" : "text-[var(--sec-sol-ink)]")}>
                {part.text}
              </span>
            ) : (
              <span className="min-w-0 flex-[1_1_200px] text-[15px] leading-[1.45] font-medium text-subtle italic">
                Yours to add
              </span>
            )}
          </div>
          {part.say.map((line) => (
            <p key={line} className={cn("m-0 border-l-2 pl-3 text-[14.5px] leading-[1.55] text-[var(--say)] italic", part.kind === "idea" ? "border-[var(--sec-idea-line)]" : "border-[var(--sec-sol-line)]")}>
              “{line}”
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
