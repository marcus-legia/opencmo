import * as React from "react"
import { cn } from "@/lib/utils"
import * as Slot from "@radix-ui/react-slot"

/**
 * The groups and menus of shadcn/ui's Sidebar. The app's frame (components/today/frame.ts) already gives the column its
 * width, its resize handle and its phone sheet, so the provider, the rail, the tooltip and the icon-only mode are left
 * out, and the sidebar colours are the app's own.
 */
function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      className={cn("relative flex w-full min-w-0 flex-col", className)}
      {...props}
    />
  )
}

function SidebarGroupLabel({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div"

  return (
    <Comp
      data-slot="sidebar-group-label"
      className={cn(
        "m-0 flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      className={cn("m-0 flex w-full min-w-0 list-none flex-col gap-0.5 p-0", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  )
}

function SidebarMenuButton({
  asChild = false,
  isActive = false,
  size = "default",
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
  isActive?: boolean
  size?: "default" | "lg"
}) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="sidebar-menu-button"
      data-size={size}
      data-active={isActive}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "peer/menu-button flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm text-foreground no-underline outline-hidden transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[active=true]:bg-primary-wash data-[active=true]:font-medium data-[active=true]:text-primary-text max-sm:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0",
        size === "lg" ? "h-12" : "h-9",
        className
      )}
      {...props}
    />
  )
}

/** shadcn lays the badge over the button's right edge; here it sits in the row, so a long name gives way to it. */
function SidebarMenuBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-menu-badge"
      className={cn(
        "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-secondary px-1.5 text-xs font-medium text-secondary-foreground tabular-nums select-none",
        className
      )}
      {...props}
    />
  )
}

export {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
}
