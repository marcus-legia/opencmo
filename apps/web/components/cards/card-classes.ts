import { chip } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

const STATE_TONE: Record<string, string> = {
  expired: "bg-muted",
  decided_elsewhere: "bg-success-wash text-success",
  failed: "bg-destructive-wash text-destructive",
  needs_credits: "bg-warning-wash text-warning",
  help_only: "bg-warning-wash text-warning",
  not_verified: "bg-warning-wash text-warning",
  requires_disclosure: "bg-warning-wash text-warning",
};

/** A card's state line (expired, decided, failed, needs credits…): its label in bold, then what to do. */
export function cardState(kind: string) {
  return cn(
    "m-0 flex flex-wrap items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] [&_b]:text-[13px] [&_b]:font-semibold [&_a]:text-inherit [&_a]:underline [&_a]:underline-offset-2",
    STATE_TONE[kind] ?? STATE_TONE.expired,
  );
}

/** A reason or rating chip, pressed when picked. */
export const reasonChip = cn(chip, "h-8 cursor-pointer px-3 text-[13px] text-foreground disabled:cursor-default disabled:opacity-50");
