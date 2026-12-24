"use client";

import type { ReactNode } from "react";

import { buttonVariants } from "@/components/shadcn/button";
import { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/shadcn/sheet";

/**
 * The frame of the Calendar's detail: over the page, from the right, or from the bottom on a phone. A file of its own
 * so the dialog library loads after the page (`CalendarView` imports it once the grid is up), not with it.
 */
export default function SlotSheet({ open, onClose, head, tag, title, footer, children }: { open: boolean; onClose: () => void; head: ReactNode; tag: ReactNode; title: string; footer: ReactNode; children: ReactNode }) {
  return (
    <Sheet open={open} onOpenChange={(on) => (on ? undefined : onClose())}>
      <SheetContent aria-describedby={undefined} data-testid="calendar-drawer">
        <SheetHeader className="justify-between pr-3">
          <span className="text-sm leading-normal inline-flex min-w-0 flex-wrap items-center gap-2">{head}</span>
          <SheetClose className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </SheetClose>
        </SheetHeader>
        <div className="flex min-h-0 flex-auto flex-col gap-3 overflow-y-auto overscroll-contain p-4 text-sm [&_p]:m-0">
          <div>{tag}</div>
          <SheetTitle asChild>
            <h2 className="m-0 text-lg leading-[1.35] font-semibold [overflow-wrap:anywhere]">{title}</h2>
          </SheetTitle>
          {children}
        </div>
        <SheetFooter className="empty:hidden max-sm:[&>*]:flex-auto">{footer}</SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
