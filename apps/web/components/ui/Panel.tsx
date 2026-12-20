import Link from "next/link";
import type { ReactNode } from "react";

import { cardSurfaceClassName } from "@/components/shadcn/card";
import { cn } from "@/lib/utils";

import { SampleTag } from "./SampleTag";

/**
 * A titled surface: header (title, optional sample tag, link or actions), an optional line under the title, a body
 * that owns its padding, and an optional foot.
 */
export function Panel({
  id,
  title,
  sub,
  mark,
  live,
  sample,
  link,
  actions,
  foot,
  white,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  /** One line under the title (the frames' grey subtitle). */
  sub?: ReactNode;
  mark?: boolean;
  live?: boolean;
  sample?: boolean;
  link?: { href: string; label: string };
  actions?: ReactNode;
  foot?: ReactNode;
  /** Card white instead of paper2 (Voice, Skills, a thread detail). */
  white?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn("v2-panel flex min-w-0 flex-col", cardSurfaceClassName, className)}>
      <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[18px] pt-3.5", sub ? "pb-1" : "border-b pb-3.5")}>
        <h2 id={id} className="m-0 flex flex-wrap items-center gap-2.5 font-sans text-[15px] font-semibold text-foreground">
          {mark ? <span className={cn("size-2 shrink-0 rounded-[2px] bg-primary", live && "animate-pulse")} aria-hidden="true" /> : null}
          {title}
          {sample ? <SampleTag /> : null}
        </h2>
        {link ? (
          <Link className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={link.href}>
            {link.label} →
          </Link>
        ) : null}
        {actions}
      </div>
      {sub ? <p className="m-0 border-b px-[18px] pb-3.5 text-sm text-muted-foreground">{sub}</p> : null}
      {children}
      {foot ? <div className="flex flex-wrap items-center gap-2.5 border-t px-[18px] py-3 text-sm text-muted-foreground">{foot}</div> : null}
    </section>
  );
}
