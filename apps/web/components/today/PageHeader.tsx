import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { PlatformMark, type LogoPlatform } from "./platform-logos";

/**
 * The one page header of the app (redesign 2026-11-28): the title, one muted status line, the platforms the page reads,
 * and on the right the page's single primary action with any secondary ones. No banner, no icon tile, no section
 * colour. On a phone it is one line, the title and the primary action; secondary buttons that have a visible label give
 * way, icon-only ones stay.
 */
export type PageHeaderProps = {
  /** The page's name, the only h1 on the page. */
  title: ReactNode;
  /** One short muted line: "Scanned 22 h ago · 13 checked". Keep it to one sentence. */
  status?: ReactNode;
  /** The platforms this page reads or posts to, drawn as their marks after the title. Each label is read aloud. */
  platforms?: { id: LogoPlatform; label: string }[];
  /** The page's one primary action, usually a shadcn `<Button>`. */
  primary?: ReactNode;
  /** Secondary actions, drawn before the primary one: outline buttons, or icon-size ones with an aria-label. */
  actions?: ReactNode;
  /** A row under the header, such as tabs or filters. */
  children?: ReactNode;
  /** `h2` when the page already has an h1 (a drawer or a pane). */
  level?: "h1" | "h2";
  id?: string;
  className?: string;
  "data-testid"?: string;
};

export function PageHeader({ title, status, platforms, primary, actions, children, level = "h1", id, className, "data-testid": testId }: PageHeaderProps) {
  const Title = level;
  // A <div>, not <header>: outside a landmark a <header> is a second "banner", and the top bar must stay the only one.
  return (
    <div className={cn("mb-6 flex min-w-0 flex-col gap-3 max-sm:mb-4 max-sm:gap-2", className)} data-testid={testId}>
      <div className="flex min-w-0 items-start gap-3 max-sm:items-center">
        <div className="flex min-w-0 flex-auto flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Title className="m-0 font-sans text-[22px] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] text-foreground max-sm:text-lg" id={id}>
              {title}
            </Title>
            {platforms?.length ? (
              <span className="inline-flex items-center gap-1.5">
                {platforms.map((p) => (
                  <span key={p.id} role="img" aria-label={p.label} title={p.label} className="inline-flex">
                    <PlatformMark platform={p.id} size={14} />
                  </span>
                ))}
              </span>
            ) : null}
          </div>
          {status ? <p className="m-0 text-sm leading-normal text-muted-foreground tabular-nums max-sm:text-[13px]">{status}</p> : null}
        </div>
        {actions || primary ? (
          <div className="flex flex-none flex-wrap items-center justify-end gap-2 max-sm:flex-nowrap">
            {/* On a phone a secondary button with a visible label gives way; an icon-only one (a `size-*` button) stays. */}
            {actions ? <span className="flex min-w-0 flex-wrap items-center gap-2 max-sm:[&>:not([class*='size-'])]:hidden">{actions}</span> : null}
            {primary}
          </div>
        ) : null}
      </div>
      {children ? <div className="min-w-0">{children}</div> : null}
    </div>
  );
}
