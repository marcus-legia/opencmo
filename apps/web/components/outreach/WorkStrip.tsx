"use client";

import { CompanyLogo } from "@/components/today/company-logo";
import { cn } from "@/lib/utils";
import { workLines, type RadarWork } from "@/lib/outreach/work";

import { Radar, ScanLine } from "./WorkScene";

/**
 * One slim row while the Email agent works: whose website it reads, who it writes to, how many are found. It says only
 * what the running job reports (`/outreach/work`), and it is gone when the agent rests, because the line above already
 * says when it goes on.
 */
export function WorkStrip({ work, zones = [], className }: { work: RadarWork | null; zones?: string[]; className?: string }) {
  if (!work) return null;
  const { now, far } = workLines(work);
  const looking = !work.writing && work.searching !== null;
  return (
    <div className={cn("flex items-center gap-4 overflow-hidden bg-muted/40 px-5 py-3 max-sm:px-4", className)} data-testid="email-work">
      <Tile work={work} />
      <div className="min-w-0 flex-auto" role="status">
        <p className="m-0 text-sm leading-snug font-semibold [overflow-wrap:anywhere]">{now}</p>
        <p className="m-0 text-[13px] text-muted-foreground tabular-nums">{far}</p>
      </div>
      {looking && zones.length > 0 ? (
        <p className="m-0 max-w-[45%] truncate text-right text-[13px] text-muted-foreground max-sm:hidden" title={zones.join(", ")}>
          {zones.join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

/** The small board on the left: a new business turns it over. */
function Tile({ work }: { work: RadarWork }) {
  const { writing } = work;
  if (!writing && !work.reading) {
    return (
      <span className="shrink-0" aria-hidden="true">
        <Radar size={48} />
      </span>
    );
  }
  const target = writing?.target ?? null;
  const reading = work.reading || writing?.step === "reading";
  return (
    <span className="shrink-0 [perspective:320px]" aria-hidden="true">
      <span key={target?.site ?? "none"} className="block animate-board-in">
        <span className="relative flex h-12 w-16 [transform:rotateY(-18deg)_rotateX(6deg)] items-center gap-1.5 overflow-hidden rounded-md border bg-card px-2 shadow-sm">
          {target ? <CompanyLogo name={target.name} site={target.site} size={20} /> : null}
          <span className="flex flex-auto flex-col gap-1.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={cn("h-[3px] origin-left rounded-full", reading ? "bg-border" : "animate-ink-loop bg-brand/70")}
                style={{ width: ["100%", "80%", "55%"][i], animationDelay: `${i * 260}ms` }}
              />
            ))}
          </span>
          {reading ? <ScanLine /> : null}
        </span>
      </span>
    </span>
  );
}
