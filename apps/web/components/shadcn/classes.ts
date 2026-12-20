/**
 * Class recipes built from shadcn/ui's own components, for markup that keeps its own element: a <Link> or <a> drawn
 * as a button, a <summary>, a native <select>, a chip that is a <button>, a row of links drawn as tabs. Each recipe
 * reuses the component's classes, so a component's look changes in one place. Prefer the component itself
 * (`<Button>`, `<Card>`, `<Input>`…) when the element is free to change.
 */
import { cn } from "@/lib/utils";

import { badgeVariants } from "./badge";
import { cardSurfaceClassName } from "./card";
import { labelClassName } from "./label";

/** A card's surface and padding, the old `.ui-card`. Add `p-0 overflow-hidden` for a flush one. */
export const surface = cn(cardSurfaceClassName, "min-w-0 p-4 data-[active]:border-primary data-[active]:ring-1 data-[active]:ring-primary");

/** A card's title row: name on the left, an action on the right. */
export const surfaceHead = "mb-3 flex min-w-0 items-center justify-between gap-2 [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold [&>h3]:m-0 [&>h3]:text-sm [&>h3]:font-semibold";

/**
 * A small label or filter chip: an outline badge. `data-tone` (accent, ok, warn, danger) colours it; as a <button> it
 * is a filter, `aria-pressed` marking the one on.
 */
export const chip = cn(
  badgeVariants({ variant: "outline" }),
  "gap-1.5 text-muted-foreground tabular-nums",
  "data-[tone=accent]:border-transparent data-[tone=accent]:bg-primary-wash data-[tone=accent]:text-primary-text",
  "data-[tone=ok]:border-transparent data-[tone=ok]:bg-success-wash data-[tone=ok]:text-success",
  "data-[tone=warn]:border-transparent data-[tone=warn]:bg-warning-wash data-[tone=warn]:text-warning",
  "data-[tone=danger]:border-transparent data-[tone=danger]:bg-destructive-wash data-[tone=danger]:text-destructive",
  "[button&]:cursor-pointer [button&]:hover:border-input [button&]:hover:text-foreground",
  "aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary",
);

/** A chip that starts with a dot in its own colour. */
export const chipDot = "before:size-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-['']";

/**
 * Two to four options in one box, as shadcn's TabsList and TabsTrigger draw them; the children are <button
 * aria-pressed>, <button aria-selected> or <a aria-current>.
 */
export const segment = cn(
  "inline-flex h-9 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground",
  "[&>*]:inline-flex [&>*]:h-full [&>*]:items-center [&>*]:justify-center [&>*]:gap-1.5 [&>*]:rounded-md [&>*]:px-2.5 [&>*]:text-sm [&>*]:font-medium [&>*]:whitespace-nowrap [&>*]:text-muted-foreground [&>*]:transition-colors",
  "[&>*:hover]:text-foreground [&>*:focus-visible]:ring-[3px] [&>*:focus-visible]:ring-ring/50 [&>*:focus-visible]:outline-none",
  "[&>[aria-pressed=true]]:bg-background [&>[aria-pressed=true]]:text-foreground [&>[aria-pressed=true]]:shadow-sm",
  "[&>[aria-selected=true]]:bg-background [&>[aria-selected=true]]:text-foreground [&>[aria-selected=true]]:shadow-sm",
  "[&>[aria-current=page]]:bg-background [&>[aria-current=page]]:text-foreground [&>[aria-current=page]]:shadow-sm",
);

/** A row of tabs on a rule, as shadcn's TabsList `line` variant draws them. */
export const lineTabs = cn(
  "flex min-w-0 gap-4 overflow-x-auto border-b",
  "[&>*]:-mb-px [&>*]:border-b-2 [&>*]:border-transparent [&>*]:py-2 [&>*]:text-sm [&>*]:font-medium [&>*]:whitespace-nowrap [&>*]:text-muted-foreground",
  "[&>*:hover]:text-foreground [&>[aria-selected=true]]:border-primary [&>[aria-selected=true]]:text-foreground [&>[aria-current=page]]:border-primary [&>[aria-current=page]]:text-foreground",
);

/** shadcn's Progress, for a <span> holding a <span style="width:…">. */
export const meter = "block h-1.5 w-full overflow-hidden rounded-full bg-primary/20 [&>span]:block [&>span]:h-full [&>span]:rounded-full [&>span]:bg-primary";

/** "Nothing here yet", centred, with the next step under it. */
export const empty = "flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground [&_p]:m-0 [&_p]:max-w-[46ch]";
export const emptyTitle = "m-0 text-base font-semibold text-foreground";

/** A field's name above it. */
export const fieldLabel = cn(labelClassName, "mb-1.5 text-[13px] font-semibold text-muted-foreground");

/** A <details> that folds: its <summary> gets a chevron that turns when open, as shadcn's Collapsible trigger. */
export const disclosure = cn(
  "[&>summary]:inline-flex [&>summary]:min-h-7 [&>summary]:cursor-pointer [&>summary]:list-none [&>summary]:items-center [&>summary]:gap-1.5 [&>summary]:rounded-sm [&>summary]:text-xs [&>summary]:font-medium [&>summary]:text-muted-foreground [&>summary]:outline-none",
  "[&>summary::-webkit-details-marker]:hidden [&>summary:hover]:text-foreground [&>summary:focus-visible]:ring-[3px] [&>summary:focus-visible]:ring-ring/50 pointer-coarse:[&>summary]:min-h-11 [&[open]>summary]:mb-2",
  "[&>summary]:before:mx-0.5 [&>summary]:before:size-1.5 [&>summary]:before:-rotate-45 [&>summary]:before:border-r-[1.5px] [&>summary]:before:border-b-[1.5px] [&>summary]:before:border-current [&>summary]:before:transition-transform [&>summary]:before:content-[''] [&[open]>summary]:before:rotate-45",
);

/** A line icon (24-unit viewBox, drawn by stroke) at 16 px; `iconSm` at 14. Lucide's own defaults. */
export const icon = "size-4 shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.75]";
export const iconSm = "size-3.5 shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.75]";
