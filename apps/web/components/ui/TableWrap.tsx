import type { ReactNode } from "react";

/**
 * Wraps a table that may scroll sideways on a phone. A scrolling region must be reachable by keyboard (axe
 * `scrollable-region-focusable`), so it is a focusable, labelled region.
 */
export function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="v2-table-wrap relative w-full overflow-x-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
