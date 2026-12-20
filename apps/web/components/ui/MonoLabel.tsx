import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A small uppercase label; `mark` adds the brand square, `live` makes it pulse. */
export function MonoLabel({
  children,
  small,
  muted,
  mark,
  live,
  as: Tag = "span",
  id,
}: {
  children: ReactNode;
  small?: boolean;
  muted?: boolean;
  mark?: boolean;
  live?: boolean;
  as?: "span" | "h2" | "h3" | "p";
  id?: string;
}) {
  const className = cn("font-sans text-xs font-medium tracking-wide uppercase", small && "text-[11px]", muted ? "text-muted-foreground" : "text-foreground");
  return (
    <Tag id={id} className={className} style={mark ? { display: "flex", alignItems: "center", gap: 10, margin: 0 } : { margin: 0 }}>
      {mark ? <span className={cn("shrink-0 rounded-[2px] bg-primary", small ? "size-[7px]" : "size-2", live && "animate-pulse")} aria-hidden="true" /> : null}
      {children}
    </Tag>
  );
}
