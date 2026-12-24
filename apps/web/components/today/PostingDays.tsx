"use client";

import { WEEK, allWeek, postsOn, type PostingPlan } from "@/lib/cmo/posting-plan";
import { cn } from "@/lib/utils";

/**
 * The days a week that get posts, one round button each. Every channel posts on the same days. The last one on stays on:
 * no days at all is what a count of 0 or the agent's switch is for. `onChange` gets undefined for every day.
 */
export function PostingDays({ days, disabled = false, onChange, className }: { days: PostingPlan["days"]; disabled?: boolean; onChange: (days: PostingPlan["days"]) => void; className?: string }) {
  const on = WEEK.map((d) => d.day).filter((d) => postsOn({ days }, d));
  return (
    <div className={cn("grid w-[272px] max-w-full grid-cols-7 gap-1", className)} role="group" aria-label="Posting days" data-testid="posting-days">
      {WEEK.map(({ day, name }) => {
        const pressed = on.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-label={name}
            aria-pressed={pressed}
            title={name}
            disabled={disabled || (pressed && on.length === 1)}
            className="aspect-square w-full cursor-pointer rounded-full border bg-background text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:border-input hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            onClick={() => onChange(allWeek(pressed ? on.filter((d) => d !== day) : [...on, day]))}
          >
            {name[0]}
          </button>
        );
      })}
    </div>
  );
}
