"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import * as SheetPrimitive from "@radix-ui/react-dialog"

/**
 * shadcn's Sheet, with two changes. It opens inside the app's `.k` root, where the colour tokens live, not in <body>.
 * And its side `responsive` is a panel on the right that turns into a sheet from the bottom on a phone, under the thumb.
 */
function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetContent({
  className,
  children,
  side = "responsive",
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & { side?: "right" | "responsive" }) {
  return (
    <SheetPrimitive.Portal container={typeof document === "undefined" ? undefined : document.querySelector<HTMLElement>(".k")}>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-black/30 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in dark:bg-black/50"
      />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-[min(400px,100vw)] flex-col border-l bg-card text-card-foreground shadow-lg outline-none data-[state=closed]:animate-sheet-right-out data-[state=open]:animate-sheet-right-in",
          side === "responsive" &&
            "max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[88dvh] max-sm:w-full max-sm:rounded-t-2xl max-sm:border-t max-sm:border-l-0 max-sm:pb-[env(safe-area-inset-bottom)] max-sm:data-[state=closed]:animate-sheet-bottom-out max-sm:data-[state=open]:animate-sheet-bottom-in",
          className
        )}
        {...props}
      >
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex items-center gap-2 border-b px-4 py-3", className)} {...props} />
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-footer" className={cn("mt-auto flex flex-wrap justify-end gap-2 border-t px-4 py-3", className)} {...props} />
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return <SheetPrimitive.Title data-slot="sheet-title" className={cn("font-semibold text-foreground", className)} {...props} />
}

export { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle }
