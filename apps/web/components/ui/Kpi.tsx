import type { ReactNode } from "react";

import { meter, surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

import { MonoLabel } from "./MonoLabel";

/** One tile of a KPI strip; put several inside `<KpiStrip>`. A null value renders a dash: "not reported", never zero. */
export function Kpi({
  label,
  value,
  text,
  delta,
  progress,
}: {
  label: string;
  value: ReactNode | null;
  /** Value is words (a goal), not a number. */
  text?: boolean;
  delta?: { label: string; direction: "up" | "down" | "flat" };
  /** 0–100. */
  progress?: number;
}) {
  return (
    <div className={cn(surface, "flex flex-col gap-1.5")}>
      <MonoLabel small muted>
        {label}
      </MonoLabel>
      <span className={text ? "text-base font-semibold" : "text-2xl font-semibold tabular-nums"}>{value ?? "–"}</span>
      {delta ? <span className={cn("text-xs", delta.direction === "up" ? "text-success" : delta.direction === "down" ? "text-destructive" : "text-muted-foreground")}>{delta.label}</span> : null}
      {progress !== undefined ? (
        <span className={meter} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
          <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </span>
      ) : null}
    </div>
  );
}

export function KpiStrip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
      {children}
    </section>
  );
}
