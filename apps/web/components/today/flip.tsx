"use client";

import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A card that turns over once to show what is on it, for the two moments worth it: someone wrote back, and Won. `back`
 * is the side seen first. `on` false, or reduced motion: the face is simply there.
 */
export function Flip({ on, back, children, className, onDone }: { on: boolean; back: ReactNode; children: ReactNode; className?: string; onDone?: () => void }) {
  const [over, setOver] = useState(false);
  const turning = on && !over;
  return (
    <div className={cn(turning && "[perspective:1400px]", className)}>
      <div
        className={cn("relative", turning && "animate-turn-over [transform-style:preserve-3d]")}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget) return;
          setOver(true);
          onDone?.();
        }}
      >
        <div className={cn(turning && "[backface-visibility:hidden]")}>{children}</div>
        {turning ? (
          <div className="pointer-events-none absolute inset-0 flex [transform:rotateY(180deg)] items-center justify-center [backface-visibility:hidden]" aria-hidden="true">
            {back}
          </div>
        ) : null}
      </div>
    </div>
  );
}
