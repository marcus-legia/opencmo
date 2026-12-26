"use client";

import type { CSSProperties, ReactNode } from "react";

import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { CompanyLogo } from "@/components/today/company-logo";
import { cn } from "@/lib/utils";
import type { RadarPerson } from "@/lib/outreach/view";
import type { RadarWork } from "@/lib/outreach/work";

/** The boards of setup, in the order the agent fills them. */
export const BOARDS = ["site", "business", "customers", "email"] as const;
export type Board = (typeof BOARDS)[number];

/** Where a board stands by its distance from the one being worked on: read ones to the left, coming ones to the right. */
function place(offset: number): CSSProperties {
  if (offset === 0) return { transform: "none", opacity: 1, zIndex: 3 };
  const side = Math.sign(offset);
  const far = Math.abs(offset);
  return {
    transform: `translateX(${side * (34 + far * 12)}%) translateZ(${-110 * far}px) rotateY(${side * -34}deg)`,
    opacity: far > 1 ? 0 : 0.5,
    zIndex: 3 - far,
  };
}

/**
 * Setup, seen: four boards standing in space, and the one the agent works on in front. Each fills with what is really
 * known by then (the business, the zones, the first email); until then it holds blank lines. A picture beside the
 * list of steps, which says the same in words, so readers skip it.
 */
export function WorkScene({
  front,
  busy,
  host,
  business,
  zones,
  work,
  email,
}: {
  front: Board;
  /** The front board is being worked on right now. */
  busy: boolean;
  host: string;
  business: { name: string | null; category: string | null; summary: string | null };
  zones: { id: string; who: string }[];
  work: RadarWork | null;
  email: RadarPerson | null;
}) {
  const at = BOARDS.indexOf(front);
  const board: Record<Board, ReactNode> = {
    site: <SiteBoard host={host} busy={busy && front === "site"} />,
    business: <BusinessBoard host={host} {...business} ink={front === "business" && busy} />,
    customers: <CustomersBoard zones={zones} work={work} ink={front === "customers" && busy} />,
    email: <EmailBoard email={email} work={work} ink={front === "email" && busy} />,
  };
  return (
    <div
      className="relative h-[316px] overflow-hidden rounded-lg bg-muted/60 bg-[radial-gradient(ellipse_70%_60%_at_50%_100%,color-mix(in_srgb,var(--brand)_16%,transparent),transparent)] [perspective:1200px] max-sm:h-[248px]"
      aria-hidden="true" data-testid="work-scene" data-front={front}>
      <div className="absolute inset-x-[19%] inset-y-8 [transform-style:preserve-3d] max-sm:inset-x-[8%] max-sm:inset-y-5">
        {BOARDS.map((id, i) => (
          <div
            key={id}
            className="absolute inset-0 transition-[transform,opacity] duration-700 ease-[cubic-bezier(.22,.8,.24,1)] [transform-style:preserve-3d]"
            style={place(i - at)}
          >
            <div className={cn("h-full overflow-hidden rounded-lg border bg-card shadow-lg", id === front && busy && "animate-board-sway")}>{board[id]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Lines nobody has written yet. */
function Blank({ widths, ink = false }: { widths: number[]; ink?: boolean }) {
  return (
    <span className="flex flex-col gap-2.5">
      {widths.map((w, i) => (
        <span key={i} className={cn("h-2 origin-left rounded-full", ink ? "animate-ink-loop bg-brand/50" : "bg-muted")} style={{ width: `${w}%`, animationDelay: `${i * 240}ms` }} />
      ))}
    </span>
  );
}

export function SiteBoard({ host, busy }: { host: string; busy: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3 py-2">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-2 rounded-full bg-border" />
        ))}
        <span className="ml-2 min-w-0 flex-auto truncate rounded-full bg-card px-3 py-0.5 text-[12px] text-muted-foreground">{host}</span>
      </div>
      <div className="relative flex flex-auto flex-col gap-4 overflow-hidden p-5">
        <div className="flex items-center gap-3">
          <CompanyLogo name={host} site={host} size={36} />
          <span className="flex-auto">
            <Blank widths={[62, 40]} />
          </span>
        </div>
        <Blank widths={[96, 88, 92, 60]} />
        {busy ? <ScanLine /> : null}
      </div>
    </div>
  );
}

function BusinessBoard({ host, name, category, summary, ink }: { ink: boolean; host: string; name: string | null; category: string | null; summary: string | null }) {
  return (
    <div className="flex h-full flex-col gap-4 p-5 [perspective:700px]">
      <div className="flex items-center gap-3">
        <CompanyLogo name={name ?? host} site={host} size={40} />
        {name ? (
          <span key="name" className="flex min-w-0 animate-ink flex-col">
            <span className="truncate text-base font-semibold">{name}</span>
            <span className="truncate text-[13px] text-muted-foreground">{category}</span>
          </span>
        ) : (
          <span className="flex-auto">
            <Blank widths={[55, 35]} ink={ink} />
          </span>
        )}
      </div>
      {summary ? <p className="m-0 line-clamp-4 animate-ink text-sm leading-relaxed [animation-delay:.35s]">{summary}</p> : <Blank widths={[95, 90, 60]} ink={ink} />}
    </div>
  );
}

function CustomersBoard({ zones, work, ink }: { ink: boolean; zones: { id: string; who: string }[]; work: RadarWork | null }) {
  const searching = work?.searching ?? null;
  return (
    <div className="flex h-full items-center gap-5 p-5 [perspective:700px]">
      <div className="min-w-0 flex-auto">
        <p className="m-0 mb-3 text-[13px] text-muted-foreground">Who buys from you</p>
        {zones.length > 0 ? (
          <ul className="m-0 flex list-none flex-col items-start gap-2 p-0">
            {zones.slice(0, 4).map((z, i) => (
              <li key={z.id} className="max-w-full animate-ink" style={{ animationDelay: `${i * 0.45}s` }}>
                <Badge variant="outline" className="block max-w-full truncate px-2.5 py-1 text-[13px]">
                  {z.who}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <Blank widths={[70, 82, 58]} ink={ink} />
        )}
      </div>
      {searching ? (
        <div className="flex shrink-0 flex-col items-center gap-2 max-sm:absolute max-sm:top-5 max-sm:right-5 max-sm:[&>span:first-child]:hidden">
          <Radar size={84} />
          <span className="text-[13px] text-muted-foreground tabular-nums">{searching.found} found</span>
        </div>
      ) : null}
    </div>
  );
}

function EmailBoard({ email, work, ink }: { ink: boolean; email: RadarPerson | null; work: RadarWork | null }) {
  const target = work?.writing?.target ?? null;
  if (!email?.draft) {
    return (
      <div className="flex h-full flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <CompanyLogo name={target?.name ?? ""} site={target?.site} size={32} />
          <span className="min-w-0 truncate text-sm font-semibold">{target?.name ?? "Your first email"}</span>
        </div>
        <Blank widths={[48]} ink={ink} />
        <Blank widths={[94, 88, 91, 52]} ink={ink} />
      </div>
    );
  }
  const lines = email.draft.body.split("\n").filter((line) => line.trim());
  return (
    <div className="flex h-full flex-col p-5 [perspective:700px]">
      <div className="flex items-center gap-3 border-b pb-3">
        <CompanyLogo name={email.name || email.site} site={email.site} size={32} />
        <span className="flex min-w-0 flex-auto flex-col">
          <span className="truncate text-sm font-semibold">{email.name || email.site}</span>
          <span className="truncate text-[13px] text-muted-foreground">{email.draft.subject}</span>
        </span>
        <span className="text-success">
          <Icon name="check" size={16} />
        </span>
      </div>
      {/* The finished email, laid down line by line. */}
      <div className="flex min-h-0 flex-auto flex-col gap-1.5 overflow-hidden pt-3 text-sm leading-relaxed [mask-image:linear-gradient(#000_70%,transparent)]">
        {lines.slice(0, 6).map((line, i) => (
          <p key={i} className="m-0 animate-ink" style={{ animationDelay: `${0.3 + i * 0.4}s` }}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The radar, lying back in space. */
export function Radar({ size }: { size: number }) {
  return (
    <span className="block" style={{ width: size, height: size, perspective: size * 4 }}>
      <span className="relative flex size-full [transform:rotateX(48deg)] items-center justify-center overflow-hidden rounded-full border bg-card">
        <span className="absolute inset-[16%] rounded-full border" />
        <span className="absolute inset-[33%] rounded-full border" />
        <span className="absolute inset-0 animate-[spin_3.6s_linear_infinite] rounded-full bg-[conic-gradient(from_0deg,transparent_65%,color-mix(in_srgb,var(--brand)_55%,transparent))]" />
        <span className="relative size-[9%] rounded-full bg-brand" />
      </span>
    </span>
  );
}

/** The line that goes down and up a page being read. */
export function ScanLine() {
  return (
    <span className="absolute inset-0 animate-scan motion-reduce:hidden">
      <span className="absolute inset-x-0 top-0 h-px bg-primary shadow-[0_0_10px_2px_color-mix(in_srgb,var(--accent)_45%,transparent)]" />
    </span>
  );
}
