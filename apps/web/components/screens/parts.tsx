/**
 * Page-level pieces of Session C's screens that `components/ui/` (Session B, U1) does not have: the page
 * wrapper and header, filter pills, error and loading blocks. The primitives
 * themselves come from `@/components/ui`.
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "@/components/icons";
import { MonoLabel, SampleTag } from "@/components/ui";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Page root inside the v2 shell: the view's column pads it, so it only stacks its blocks. */
export function Screen({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("mx-auto flex w-full flex-col gap-[18px]", className)} data-testid={`v2-${label.toLowerCase()}`}>
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  numeral,
  title,
  sub,
  sample,
  actions,
}: {
  eyebrow: string;
  /** Department numeral (I–VI), drawn in brand-deep before the eyebrow. */
  numeral?: string;
  title: ReactNode;
  sub?: ReactNode;
  sample?: boolean;
  actions?: ReactNode;
}) {
  const icon = HEAD_ICON[eyebrow.toLowerCase()];
  return (
    <header className="flex flex-wrap items-start gap-3.5">
      {icon ? (
        <span className="inline-flex size-10 flex-none items-center justify-center rounded-[10px] border bg-muted text-foreground" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-0.5">
        {/* The eyebrow only when it adds something: a page titled with the agent's name does not repeat it. */}
        {title !== eyebrow || sample ? (
          <span className="flex flex-wrap items-center gap-2">
            {title === eyebrow ? null : numeral ? <span className="text-[12.5px] text-subtle">{`${numeral} · ${eyebrow}`}</span> : <MonoLabel muted>{eyebrow}</MonoLabel>}
            {sample && <SampleTag />}
          </span>
        ) : null}
        <h1 className="text-[22px] leading-normal font-semibold tracking-[-0.4px]">{title}</h1>
        {sub && <p className="max-w-[720px] text-[14px] text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2 self-center">{actions}</div>}
    </header>
  );
}

/** The agent's tile on its page (canvas AgentSales.dc.html): the same Lucide icon as the rail. */
const HEAD_ICON: Record<string, IconName> = {
  writer: "pencil",
  studio: "film",
  schedule: "calendar",
  sales: "message-circle",
  library: "file-text",
  research: "search",
  analytics: "chart-column",
  brain: "sparkles",
  settings: "settings",
};

/** B's `Panel` now carries `sub`, `foot` and `white` itself; pages keep importing it from here. */
export { Panel } from "@/components/ui";

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-[4px] border border-destructive bg-destructive-wash px-4 py-3 text-[13px] text-destructive">
      {children}
    </p>
  );
}

/** Loading state of a page: grey blocks, no spinner. */
export function SkeletonBlocks({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 [&>span]:block [&>span]:h-[72px] [&>span]:rounded-[4px] [&>span]:bg-muted [&>span:first-child]:h-11 [&>span:first-child]:w-3/5" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows + 1 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}
