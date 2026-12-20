import type { ReactNode } from "react";

import { Badge } from "@/components/shadcn/badge";

export type ChipTone = "running" | "waiting" | "stuck" | "posted" | "scheduled" | "idle";

const TONE: Record<ChipTone, string> = {
  running: "border-transparent bg-primary text-primary-foreground",
  waiting: "border-transparent bg-primary-wash text-primary-text",
  stuck: "border-transparent bg-destructive-wash text-destructive",
  posted: "border-transparent bg-success-wash text-success",
  scheduled: "",
  idle: "text-muted-foreground",
};

export function Chip({ tone, children, "aria-label": label }: { tone: ChipTone; children: ReactNode; "aria-label"?: string }) {
  return (
    <Badge variant="outline" data-tone={tone} aria-label={label} className={TONE[tone]}>
      {children}
    </Badge>
  );
}
